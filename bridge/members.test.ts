import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { handleBoardRoute, PANE_HEADER, type BoardContext } from "./board-routes.ts";
import { BoardDb } from "./db.ts";
import { runGit, type GitRunner } from "./git.ts";
import { handleMembersRoute, personOf } from "./members.ts";
import { parseInvitation } from "./project-join.ts";

// `gh` is simulated from end to end: no test reaches GitHub, invites or removes anyone.

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

interface FakeRepo {
  org?: boolean;
  private?: boolean;
  admin?: boolean;
  push?: boolean;
  members: Record<string, string>;
  invited?: Record<string, { expired?: boolean }>;
  /** Access that comes from a team: a DELETE answers 204 and changes nothing. */
  team?: string[];
  /** What a write on this repo answers instead. */
  refuse?: string;
}

const IDS: Record<string, number> = { boss: 1, ana: 42, zoe: 77 };

/** GitHub as `gh api` shows it, with the shapes read on a real repository. */
function github(repos: Record<string, FakeRepo>) {
  const calls: string[][] = [];
  const out = (v?: unknown) => ({ ok: true, stdout: v === undefined ? "" : JSON.stringify(v), stderr: "" });
  const lines = (v: unknown[]) => ({ ok: true, stdout: v.map((x) => JSON.stringify(x)).join("\n"), stderr: "" });
  const no = (stderr: string) => ({ ok: false, stdout: '{"message":"raw"}', stderr });
  const gh: GitRunner = async (args) => {
    calls.push(args);
    expect(args.slice(0, 3)).toEqual(["api", "--hostname", "github.com"]);
    const method = args.includes("-X") ? args[args.indexOf("-X") + 1]! : "GET";
    const path = args.find((a) => /^(repos|users?)(\/|$)/.test(a))!.replace(/\?.*/, "");
    if (path === "user") return out({ login: "boss", id: 1 });
    const user = /^users\/(.+)$/.exec(path)?.[1]?.toLowerCase();
    if (user) return user === "acme" ? out({ login: "acme", id: 9, type: "Organization" }) : IDS[user] ? out({ login: user, id: IDS[user], type: "User" }) : no("gh: Not Found (HTTP 404)");
    const [, owner, name, what, who] = path.split("/");
    const r = repos[`${owner}/${name}`];
    if (!r) return no("gh: Not Found (HTTP 404)");
    const admin = r.admin !== false;
    if (!what) return out({ full_name: `${owner}/${name}`, private: r.private !== false, owner: { login: owner, type: r.org ? "Organization" : "User" }, permissions: { admin, push: r.push !== false } });
    if (method !== "GET" && r.refuse) return no(r.refuse);
    r.invited ??= {};
    if (what === "collaborators" && !who) return lines(Object.entries(r.members).map(([login, role_name]) => ({ login, id: IDS[login], role_name })));
    if (what === "invitations" && !who) return lines(Object.entries(r.invited).map(([login, i]) => ({ id: IDS[login], invitee: { login, id: IDS[login] }, permissions: "write", created_at: "2026-12-29T00:00:00Z", expired: !!i.expired })));
    if (what === "invitations") {
      const login = Object.keys(r.invited).find((l) => IDS[l] === Number(who))!;
      delete r.invited[login];
      return out();
    }
    if (method === "PUT") {
      r.invited[who!] = {};
      return out({ id: IDS[who!] });
    }
    if (method === "DELETE") {
      if (!r.team?.includes(who!)) delete r.members[who!];
      return out();
    }
    return r.members[who!] ? out() : no("gh: Not Found (HTTP 404)");
  };
  const writes = () => calls.filter((c) => c.includes("-X"));
  return { gh, calls, writes, repos };
}

const CODE = "boss/app";
const BOARD = "boss/app-board";
const both = (over: { code?: Partial<FakeRepo>; board?: Partial<FakeRepo> } = {}) =>
  github({ [CODE]: { members: { boss: "admin" }, ...over.code }, [BOARD]: { members: { boss: "admin" }, ...over.board } });

const sh = async (cwd: string, ...args: string[]) => {
  const r = await runGit(args, cwd);
  if (!r.ok) throw new Error(r.stderr);
};

async function project(hub: { gh: GitRunner }, o: { code?: string; board?: string | null; people?: string; login?: string } = {}) {
  const repo = mkdtempSync(join(tmpdir(), "herdwise-members-"));
  dirs.push(repo);
  await sh(repo, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.email", "boss@t"], ["user.name", "Boss"], ["commit.gpgsign", "false"]]) await sh(repo, "config", k!, v!);
  if (o.people) {
    await Bun.write(join(repo, ".herdwise/people.toml"), o.people);
    await sh(repo, "add", ".");
  }
  await sh(repo, "commit", "-q", "--allow-empty", "-m", "init");
  await sh(repo, "remote", "add", "origin", o.code ?? `git@github.com:${CODE}.git`);
  if (o.board !== null) await sh(repo, "remote", "add", "board", o.board ?? `git@github.com:${BOARD}.git`);
  const db = new BoardDb(":memory:");
  db.setRepoListed(repo, true);
  db.setRepoShare(repo, o.board === null ? "origin" : "board");
  const audit: unknown[] = [];
  const ctx = {
    db,
    session: "s",
    device: null,
    audit: { record: (e: unknown) => void audit.push(e) },
    guard: () => null,
    json: (d: unknown, status = 200) => Response.json(d, { status }),
    text: (b: string, status: number) => new Response(b, { status }),
    peers: { outbound: () => [], view: () => ({ inbound: [{ name: "ana-laptop", login: o.login ?? "ana@corp.com", pairedAt: null, launch: [] }, { name: "attic", login: null, pairedAt: null, launch: [] }] }) },
  } as unknown as BoardContext;
  const call = async (method: "GET" | "POST", path: string, body?: unknown, pane?: string) => {
    const url = `http://x/api/projects/members${path}`;
    const req = new Request(url, { method, headers: pane ? { [PANE_HEADER]: pane } : {}, ...(body ? { body: JSON.stringify(body) } : {}) });
    const res = (await handleMembersRoute(new URL(url).pathname, req, ctx, hub.gh))!;
    const text = await res.text();
    return { status: res.status, text, body: (text.startsWith("{") ? JSON.parse(text) : null) as any };
  };
  const q = `repo=${encodeURIComponent(repo)}`;
  return { repo, db, ctx, audit, call, q };
}

const PEOPLE = '[[people]]\nemail = "ana@corp.com"\nname = "Ana Lima"\naliases = ["ana@home.net"]\ngithub = "Ana"\n';

describe("who may ask, and for whom", () => {
  test("inviting, cancelling and removing are refused to an agent pane, before GitHub is asked", async () => {
    const hub = both();
    const p = await project(hub);
    for (const path of ["/invite", "/cancel", "/remove"]) expect((await p.call("POST", path, { repo: p.repo, login: "ana" }, "p1")).status).toBe(403);
    expect(hub.calls).toEqual([]);
    // Through the board's own dispatch too: the hook is wired.
    const res = await handleBoardRoute("/api/projects/members/invite", new Request("http://x/api/projects/members/invite", { method: "POST", headers: { [PANE_HEADER]: "p1" }, body: "{}" }), { ...p.ctx, engine: { current: () => ({ agents: [] }) } } as unknown as BoardContext);
    expect(res!.status).toBe(403);
  });

  test("a login that is not one, an organization and an unknown account are refused, nothing written", async () => {
    const hub = both();
    const p = await project(hub);
    for (const login of ["", "ana@corp.com", "-x", "../boss", "a/b", "a b", "x".repeat(40), 3]) expect((await p.call("POST", "/invite", { repo: p.repo, login })).body).toMatchObject({ kind: "login" });
    expect(hub.calls).toEqual([]);
    expect((await p.call("POST", "/invite", { repo: p.repo, login: "ghost" })).body).toMatchObject({ ok: false, kind: "no-account" });
    expect((await p.call("POST", "/invite", { repo: p.repo, login: "acme" })).body).toMatchObject({ ok: false, kind: "no-account" });
    expect(hub.writes()).toEqual([]);
  });

  test("the repository comes from the project: any other one is refused", async () => {
    const hub = both();
    const p = await project(hub);
    expect((await p.call("POST", "/invite", { repo: "/somewhere/else", login: "ana" })).status).toBe(404);
    expect((await p.call("GET", "?repo=/somewhere/else")).status).toBe(404);
    for (const extra of [{ slug: "x/y" }, { on: ["x/y"] }, { on: [] }, { on: "code" }]) expect((await p.call("POST", "/invite", { repo: p.repo, login: "ana", ...extra })).status).toBe(400);
    expect(hub.writes()).toEqual([]);
    const same = await project(both(), { board: null });
    expect((await same.call("POST", "/invite", { repo: same.repo, login: "ana", on: ["board"] })).status).toBe(400);
  });

  test("the owner and oneself are never removed", async () => {
    const mine = both();
    const p = await project(mine);
    expect((await p.call("POST", "/remove", { repo: p.repo, login: "BOSS" })).body).toMatchObject({ kind: "self" });
    const org = github({ "zoe/app": { members: { zoe: "admin", boss: "admin" } } });
    const other = await project(org, { code: "https://github.com/zoe/app.git", board: null });
    expect((await other.call("POST", "/remove", { repo: other.repo, login: "zoe" })).body).toMatchObject({ kind: "owner" });
    expect((await other.call("GET", `/remove?${other.q}&login=zoe`)).body).toMatchObject({ kind: "owner" });
    expect([...mine.writes(), ...org.writes()]).toEqual([]);
    // Not knowing who we are is not a yes.
    const blind = await project({ gh: async (a, c) => (a.includes("user") ? { ok: false, stdout: "", stderr: "gh: HTTP 502" } : mine.gh(a, c)) });
    expect((await blind.call("POST", "/remove", { repo: blind.repo, login: "ana" })).status).toBe(409);
    expect(mine.writes()).toEqual([]);
  });
});

describe("reading", () => {
  test("one line per person, with the right on each repository, and the invitations waiting", async () => {
    const hub = both({ code: { members: { boss: "admin", ana: "write" } }, board: { invited: { ana: {}, zoe: { expired: true } } } });
    const p = await project(hub, { people: PEOPLE });
    const { body } = await p.call("GET", `?${p.q}`);
    expect(body).toMatchObject({ ok: true, shared: true, separate: true, me: "boss" });
    expect(body.repos).toMatchObject([{ role: "code", name: CODE, ok: true, canManage: true, canReadOnly: false }, { role: "board", name: BOARD, ok: true }]);
    expect(body.members).toMatchObject([
      { login: "ana", person: { email: "ana@corp.com", name: "Ana Lima" }, access: { code: "write", board: null }, self: false },
      { login: "boss", person: null, access: { code: "admin", board: "admin" }, self: true, owner: true },
    ]);
    expect(body.invitations).toMatchObject([{ login: "ana", on: "board", expired: false }, { login: "zoe", on: "board", expired: true }]);
  });

  test("an identity is matched when it is sure, never guessed", () => {
    const roster = [{ email: "ana@corp.com", name: "Ana", aliases: [], github: "ana" }];
    const names = (...emails: string[]) => Object.fromEntries(emails.map((email) => [email, { email, name: email, initials: "" }]));
    expect(personOf({ login: "ANA", id: 42 }, roster, {})?.email).toBe("ana@corp.com");
    expect(personOf({ login: "zoe", id: 77 }, [], names("77+old-zoe@users.noreply.github.com"))?.email).toBe("77+old-zoe@users.noreply.github.com");
    // Same local part, another account's number, a form without number: not proofs.
    expect(personOf({ login: "zoe", id: 77 }, [], names("zoe@corp.com", "78+zoe@users.noreply.github.com", "zoe@users.noreply.github.com"))).toBeNull();
    expect(personOf({ login: "ana", id: 42 }, [...roster, { email: "b@x", name: "B", aliases: [], github: "Ana" }], {})).toBeNull();
    expect(personOf({ login: "ana", id: 42 }, [{ email: "42+ana@users.noreply.github.com", name: "Z", aliases: [], github: "zoe" }], names("42+ana@users.noreply.github.com"))).toBeNull();
  });

  test("another host, or too few rights, is a clear answer without a raw error", async () => {
    const hub = both({ code: { admin: false, push: false } });
    const away = await project(hub, { code: "git@git.example.org:team/app.git", board: null });
    const seen = (await away.call("GET", `?${away.q}`)).body;
    expect(seen.repos).toMatchObject([{ role: "code", ok: false, kind: "other-host", page: "https://git.example.org/team/app" }]);
    expect(hub.calls).toEqual([]);
    expect((await away.call("POST", "/invite", { repo: away.repo, login: "ana" })).body).toMatchObject({ ok: false, kind: "other-host" });
    expect((await away.call("GET", `/remove?${away.q}&login=ana`)).body).toMatchObject({ ok: false, kind: "other-host" });
    expect(hub.calls).toEqual([]);
    const p = await project(hub);
    const { body, text } = await p.call("GET", `?${p.q}`);
    expect(body.repos[0]).toMatchObject({ ok: false, kind: "no-right" });
    expect(body.members[0].access).toEqual({ board: "admin" }); // the code's: unknown, not « none »
    expect(text).not.toMatch(/HTTP \d|gh:|raw/);
  });
});

describe("inviting", () => {
  test("by login on both repositories, and the message is read back by « Join a project »", async () => {
    const hub = both();
    const p = await project(hub);
    const { body } = await p.call("POST", "/invite", { repo: p.repo, login: "@ana", lang: "fr" });
    expect(body).toMatchObject({ ok: true, state: "done", results: [{ role: "code", ok: true, state: "invited" }, { role: "board", ok: true, state: "invited" }] });
    // A personal repository takes no permission: it is always write.
    expect(hub.writes().join()).not.toContain("permission");
    expect(hub.writes().map((c) => c.slice(3, 6))).toEqual([["-X", "PUT", `repos/${CODE}/collaborators/ana`], ["-X", "PUT", `repos/${BOARD}/collaborators/ana`]]);
    const invitation = { code: `git@github.com:${CODE}.git`, board: `git@github.com:${BOARD}.git` };
    expect(parseInvitation(body.message)).toEqual(invitation);
    expect(body.message).toContain(`https://github.com/${BOARD}/invitations`);
    expect(parseInvitation((await p.call("GET", `/message?${p.q}`)).body.message)).toEqual(invitation);
    expect(p.audit).toHaveLength(1);
  });

  test("the message of a board in the code's repository names it once, and never a credential", async () => {
    const p = await project(both(), { code: `https://tok3n@github.com/${CODE}.git`, board: null });
    const { message } = (await p.call("GET", `/message?${p.q}`)).body;
    expect(parseInvitation(message)).toEqual({ code: `https://github.com/${CODE}.git`, board: `https://github.com/${CODE}.git` });
    expect(message).not.toMatch(/tok3n|board=/);
  });

  test("taken on one repository and refused on the other: said as partial, and asked again it completes", async () => {
    const hub = both({ board: { refuse: "gh: Validation Failed (HTTP 422)" } });
    const p = await project(hub);
    const first = await p.call("POST", "/invite", { repo: p.repo, login: "ana" });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ ok: false, state: "partial", results: [{ role: "code", ok: true, state: "invited" }, { role: "board", ok: false, kind: "refused" }] });
    expect(first.text).not.toContain("422");
    delete hub.repos[BOARD]!.refuse;
    expect((await p.call("POST", "/invite", { repo: p.repo, login: "ana" })).body).toMatchObject({ state: "done", results: [{ state: "already-invited" }, { state: "invited" }] });
  });

  test("one repository only; a member keeps the right they have; an expired invitation is sent again", async () => {
    const hub = both({ code: { members: { boss: "admin", ana: "admin" } }, board: { invited: { ana: { expired: true } } } });
    const p = await project(hub);
    expect((await p.call("POST", "/invite", { repo: p.repo, login: "ana", on: ["code"] })).body.results).toMatchObject([{ role: "code", state: "already-member" }]);
    expect(hub.writes()).toEqual([]);
    expect((await p.call("POST", "/invite", { repo: p.repo, login: "ana", on: ["board"] })).body.results).toMatchObject([{ role: "board", state: "invited" }]);
  });

  test("« reads only » is for an organization's repository", async () => {
    const hub = both();
    const p = await project(hub);
    expect((await p.call("POST", "/invite", { repo: p.repo, login: "ana", readOnly: true })).body).toMatchObject({ kind: "read-only" });
    expect(hub.writes()).toEqual([]);
    const org = github({ "acme/app": { org: true, members: { boss: "admin" } } });
    const o = await project(org, { code: "git@github.com:acme/app.git", board: null });
    expect((await o.call("GET", `?${o.q}`)).body.repos[0].canReadOnly).toBe(true);
    await o.call("POST", "/invite", { repo: o.repo, login: "ana", readOnly: true });
    expect(org.writes()[0]).toEqual(expect.arrayContaining(["-f", "permission=pull"]));
  });
});

describe("cancelling and removing", () => {
  test("an invitation is cancelled where it waits", async () => {
    const hub = both({ board: { invited: { ana: {}, zoe: {} } } });
    const p = await project(hub);
    expect((await p.call("POST", "/cancel", { repo: p.repo, login: "ana" })).body).toMatchObject({ ok: true, state: "done", results: [{ role: "code", state: "absent" }, { role: "board", state: "cancelled" }] });
    expect(Object.keys(hub.repos[BOARD]!.invited!)).toEqual(["zoe"]);
    expect((await p.call("POST", "/cancel", { repo: p.repo, login: "ana" })).status).toBe(404);
  });

  test("before a removal: what is cut, and what stays", async () => {
    const hub = both({ code: { private: false, members: { boss: "admin", ana: "write" } }, board: { invited: { ana: {} } } });
    const p = await project(hub, { people: PEOPLE });
    const card = (over: object) => p.db.patchCard(p.db.createCard({ title: "t", repoPath: p.repo }).id, over)!;
    const mine = card({ assignee: "ana@home.net" });
    card({ assignee: "ana@corp.com", status: "done" });
    card({ assignee: "zoe@corp.com" });
    const { body } = await p.call("GET", `/remove?${p.q}&login=ana`);
    expect(body).toMatchObject({
      ok: true,
      person: { email: "ana@corp.com" },
      repos: [{ role: "code", state: "member", privateForksDeleted: false }, { role: "board", state: "invited", privateForksDeleted: true }],
      machines: { theirs: ["ana-laptop"], unknown: ["attic"] },
      downloadedStays: true,
    });
    expect(body.cards.map((c: any) => [c.id, c.assigned, c.held])).toEqual([[mine.id, true, false]]);
    expect(hub.writes()).toEqual([]);
    // Nobody matched: the cards are unknown, not « none ».
    hub.repos[CODE]!.members.zoe = "write";
    expect((await p.call("GET", `/remove?${p.q}&login=zoe`)).body).toMatchObject({ person: null, cards: null, machines: { theirs: [], unknown: ["ana-laptop", "attic"] } });
  });

  test("removing also cancels what still waits, and an access left by a team is said", async () => {
    const hub = both({ code: { members: { boss: "admin", ana: "write" } }, board: { invited: { ana: {} } } });
    const p = await project(hub);
    expect((await p.call("POST", "/remove", { repo: p.repo, login: "ana" })).body).toMatchObject({ state: "done", results: [{ state: "removed" }, { state: "cancelled" }] });
    expect(hub.repos[CODE]!.members).toEqual({ boss: "admin" });
    const org = github({ "acme/app": { org: true, members: { boss: "admin", ana: "write" }, team: ["ana"] } });
    const o = await project(org, { code: "git@github.com:acme/app.git", board: null });
    expect((await o.call("POST", "/remove", { repo: o.repo, login: "ana" })).body).toMatchObject({ ok: false, state: "failed", results: [{ ok: false, kind: "organization" }] });
  });

  test("not an administrator there: refused in a sentence, the other repository still done", async () => {
    const hub = both({ code: { members: { boss: "write", ana: "write" }, admin: false }, board: { members: { boss: "admin", ana: "write" } } });
    // The code is someone else's in real life; only the right matters here.
    const p = await project(hub);
    expect((await p.call("POST", "/remove", { repo: p.repo, login: "ana" })).body).toMatchObject({ state: "partial", results: [{ role: "code", ok: false, kind: "no-right" }, { role: "board", ok: true, state: "removed" }] });
  });
});
