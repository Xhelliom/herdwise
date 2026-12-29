import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { handleBoardRepoRoute } from "./board-repo.ts";
import { handleBoardRoute, PANE_HEADER, type BoardContext } from "./board-routes.ts";
import { BoardDb } from "./db.ts";
import { remoteAddresses, runGit, type GitRunner } from "./git.ts";
import { Hlc } from "./journal.ts";
import { JournalSync } from "./journal-sync.ts";
import { visibilityProbe } from "./remote-visibility.ts";

// `gh` is simulated from end to end: no test reaches GitHub or creates a repository there.

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const askGitHub = visibilityProbe.ask;
afterEach(() => void (visibilityProbe.ask = askGitHub));
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "herdwise-board-repo-"));
  dirs.push(d);
  return d;
};

const TIMEOUT = "gh api: timed out after 30 s";

function github(o: { repos?: Record<string, string>; orgs?: string[] } = {}) {
  /** slug → visibility. */
  const repos: Record<string, string> = { "boss/app": "public", ...o.repos };
  const creations: string[][] = [];
  const hub = {
    repos,
    creations,
    /** What a creation becomes, whatever was asked. */
    createsAs: "private",
    /** What the creation answers instead of a yes; `done`: it was created all the same. */
    refuse: null as { stderr: string; done: boolean } | null,
    /** What reading a repository answers instead, once something was created. */
    blind: null as string | null,
    gh: (async (args) => {
      const out = (v: unknown) => ({ ok: true, stdout: JSON.stringify(v), stderr: "" });
      const no = (stderr: string) => ({ ok: false, stdout: "", stderr });
      expect(args.slice(0, 3)).toEqual(["api", "--hostname", "github.com"]);
      const path = args.find((a) => /^(repos|users?|orgs)(\/|$)/.test(a))!.replace(/\?.*/, "");
      if (args.includes("-X")) {
        expect(args[args.indexOf("-X") + 1]).toBe("POST");
        creations.push(args);
        // Private is asked as a boolean, and nothing else is.
        expect(args[args.indexOf("-F") + 1]).toBe("private=true");
        const owner = path === "user/repos" ? "boss" : /^orgs\/(.+)\/repos$/.exec(path)![1]!;
        const slug = `${owner}/${args[args.indexOf("-f") + 1]!.slice("name=".length)}`;
        if (hub.refuse && !hub.refuse.done) return no(hub.refuse.stderr);
        if (repos[slug]) return no("gh: Repository creation failed. (HTTP 422)");
        repos[slug] = hub.createsAs;
        return hub.refuse ? no(hub.refuse.stderr) : out({ full_name: slug });
      }
      if (path === "user") return out({ login: "boss", id: 1 });
      if (path === "user/orgs") return { ok: true, stdout: (o.orgs ?? []).map((login) => JSON.stringify({ login })).join("\n"), stderr: "" };
      if (hub.blind && creations.length) return no(hub.blind);
      const slug = path.slice("repos/".length);
      return repos[slug] ? out({ full_name: slug, private: repos[slug] !== "public", visibility: repos[slug] }) : no("gh: Not Found (HTTP 404)");
    }) as GitRunner,
  };
  return hub;
}

const sh = async (cwd: string, ...args: string[]) => {
  const r = await runGit(args, cwd);
  if (!r.ok) throw new Error(r.stderr);
  return r.stdout.trim();
};

async function project(hub: { gh: GitRunner }, origin: string | null = "git@github.com:boss/app.git") {
  const repo = temp();
  await sh(repo, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.email", "boss@t"], ["user.name", "Boss"], ["commit.gpgsign", "false"]]) await sh(repo, "config", k!, v!);
  await sh(repo, "commit", "-q", "--allow-empty", "-m", "init");
  if (origin) await sh(repo, "remote", "add", "origin", origin);
  const db = new BoardDb(":memory:");
  const audit: unknown[] = [];
  const probed: string[] = [];
  const probe = { answer: { ok: true, board: false } as Awaited<ReturnType<typeof import("./git.ts").probeRemote>> };
  const ctx = {
    db,
    cfg: { stateDir: temp() },
    session: "s",
    device: null,
    audit: { record: (e: unknown) => void audit.push(e) },
    guard: () => null,
    json: (d: unknown, status = 200) => Response.json(d, { status }),
    text: (b: string, status: number) => new Response(b, { status }),
  } as unknown as BoardContext;
  const call = async (method: string, path: string, body?: unknown, pane?: string) => {
    const url = `http://x/api/repos/board-repo${path}`;
    const req = new Request(url, { method, headers: pane ? { [PANE_HEADER]: pane } : {}, ...(body ? { body: JSON.stringify(body) } : {}) });
    const res = (await handleBoardRepoRoute(new URL(url).pathname, req, ctx, hub.gh, async (url) => {
      probed.push(url);
      return probe.answer;
    }))!;
    const text = await res.text();
    return { status: res.status, body: (text.startsWith("{") ? JSON.parse(text) : text) as any };
  };
  return {
    repo, db, ctx, audit, probed, probe, call,
    ask: (q = "") => call("GET", `?repo=${encodeURIComponent(repo)}${q}`),
    create: (name = "app-board", owner = "boss") => call("POST", "", { repo, owner, name }),
    remotes: async () => Object.fromEntries(await remoteAddresses(repo)),
  };
}
const ORIGIN = { origin: ["git@github.com:boss/app.git"] };

describe("who may, and what is shown first", () => {
  test("creating or connecting is refused to an agent pane, before GitHub is asked", async () => {
    const hub = github();
    const p = await project(hub);
    for (const body of [{ repo: p.repo, owner: "boss", name: "app-board" }, { repo: p.repo, address: "git@github.com:boss/other.git" }])
      expect((await p.call("POST", "", body, "p1")).status).toBe(403);
    // Through the board's own dispatch too: the hook is wired.
    const res = await handleBoardRoute("/api/repos/board-repo", new Request("http://x/api/repos/board-repo", { method: "POST", headers: { [PANE_HEADER]: "p1" }, body: "{}" }), p.ctx);
    expect(res!.status).toBe(403);
    expect(hub.creations).toEqual([]);
    expect(await p.remotes()).toEqual(ORIGIN);
  });

  test("the proposal names the account, the organizations and a name, and creates nothing", async () => {
    const hub = github({ orgs: ["acme"] });
    const p = await project(hub);
    expect((await p.ask()).body).toEqual({ ok: true, owners: ["boss", "acme"], owner: "boss", name: "app-board", taken: false, unfinished: null });
    // The code's organization first: its people are there.
    expect((await (await project(hub, "https://github.com/acme/Site.git")).ask()).body).toMatchObject({ owner: "acme", name: "Site-board" });
    expect((await (await project(hub, "git@gitlab.com:boss/tool.git")).ask()).body).toMatchObject({ owner: "boss", name: "tool-board" });
    expect(hub.creations).toEqual([]);
  });

  test("a creation names its account and its name; neither can carry a path", async () => {
    const hub = github();
    const p = await project(hub);
    for (const [owner, name] of [["", "a"], ["boss", ""], ["a/b", "c"], ["boss", "../x"], ["boss", ".."], ["boss", "a b"], ["boss", "x.git"], ["boss", "x".repeat(101)], [3, "a"]])
      expect((await p.call("POST", "", { repo: p.repo, owner, name })).status).toBe(400);
    expect((await p.call("POST", "", { repo: "relative", owner: "boss", name: "a" })).status).toBe(400);
    expect(hub.creations).toEqual([]);
  });

  test("a name already taken is said, never reused", async () => {
    const hub = github({ repos: { "boss/app-board": "private" } });
    const p = await project(hub);
    expect((await p.ask()).body).toMatchObject({ taken: true, unfinished: null });
    expect((await p.ask("&owner=boss&name=other")).body).toMatchObject({ name: "other", taken: false });
    expect(await p.create()).toMatchObject({ status: 409, body: { ok: false, kind: "taken" } });
    expect(hub.creations).toEqual([]);
    expect(await p.remotes()).toEqual(ORIGIN);
  });
});

describe("creating it", () => {
  test("created private, read back, then a remote in the code's protocol", async () => {
    const hub = github({ orgs: ["acme"] });
    const p = await project(hub);
    await sh(p.repo, "remote", "add", "board", "git@example.com:someone/else.git");
    expect((await p.create()).body).toEqual({ ok: true, remote: "board-2", name: "boss/app-board", created: true });
    expect(hub.repos["boss/app-board"]).toBe("private");
    expect((await p.remotes())["board-2"]).toEqual(["git@github.com:boss/app-board.git"]);
    expect(p.db.repoShare(p.repo)).toBeNull();
    const q = await project(hub, "https://github.com/acme/site.git");
    expect((await q.create("site-board", "acme")).body).toMatchObject({ ok: true, remote: "board" });
    expect((await q.remotes()).board).toEqual(["https://github.com/acme/site-board.git"]);
    expect(hub.creations[1]).toContain("orgs/acme/repos");
  });

  test("created but not private: it stops there, connects nothing, and picks up once private", async () => {
    for (const as of ["public", "internal"]) {
      const hub = github();
      hub.createsAs = as;
      const p = await project(hub);
      for (let i = 0; i < 2; i++) {
        expect(await p.create()).toMatchObject({ status: 409, body: { ok: false, kind: "not-private", name: "boss/app-board" } });
        expect(await p.remotes()).toEqual(ORIGIN);
        expect(p.db.repoShare(p.repo)).toBeNull();
      }
      hub.repos["boss/app-board"] = "private";
      expect((await p.create()).body).toMatchObject({ ok: true, remote: "board", created: false });
      expect(hub.creations).toHaveLength(1);
    }
  });

  test("visibility that cannot be read back is not a yes; trying again creates no second one", async () => {
    const hub = github();
    hub.blind = "gh: HTTP 502";
    const p = await project(hub);
    expect(await p.create()).toMatchObject({ status: 409, body: { ok: false, kind: "offline", name: "boss/app-board" } });
    expect(await p.remotes()).toEqual(ORIGIN);
    // Neither may another name be created while that one cannot be looked at.
    expect((await p.create("another")).body).toMatchObject({ ok: false, kind: "offline" });
    hub.blind = null;
    expect((await p.ask()).body).toMatchObject({ unfinished: "boss/app-board" });
    expect((await p.create("another")).body).toMatchObject({ ok: false, kind: "unfinished", name: "boss/app-board" });
    expect((await p.create()).body).toMatchObject({ ok: true, remote: "board", created: false });
    // Once more, already connected: the same remote.
    expect((await p.create()).body).toMatchObject({ ok: true, remote: "board", created: false });
    expect(hub.creations).toHaveLength(1);
    expect(Object.keys(hub.repos)).toEqual(["boss/app", "boss/app-board"]);
  });

  test("a creation that timed out is found again, or done again when it never happened", async () => {
    const hub = github();
    const p = await project(hub);
    hub.refuse = { stderr: TIMEOUT, done: true };
    expect((await p.create()).body).toMatchObject({ ok: false, kind: "timeout" });
    expect((await p.create()).body).toMatchObject({ ok: true, created: false });
    expect(hub.creations).toHaveLength(1);

    const never = github();
    const q = await project(never);
    never.refuse = { stderr: TIMEOUT, done: false };
    expect((await q.create()).body).toMatchObject({ ok: false, kind: "timeout" });
    never.refuse = null;
    expect((await q.ask()).body).toMatchObject({ unfinished: null });
    expect((await q.create()).body).toMatchObject({ ok: true, created: true });
  });

  test("a plain refusal leaves no claim on that name", async () => {
    const hub = github({ orgs: ["acme"] });
    const p = await project(hub);
    hub.refuse = { stderr: "gh: Must have admin rights (HTTP 403)", done: false };
    expect((await p.create("app-board", "acme")).body).toMatchObject({ ok: false, kind: "no-right" });
    // Someone else creates it meanwhile: it is taken, not ours.
    hub.repos["acme/app-board"] = "private";
    expect((await p.create("app-board", "acme")).body).toMatchObject({ kind: "taken" });
  });

  test("two requests at once create one repository", async () => {
    const hub = github();
    const p = await project(hub);
    const both = await Promise.all([p.create("a"), p.create("b")]);
    expect(both.map((r) => r.body.kind ?? "ok").sort()).toEqual(["busy", "ok"]);
    expect(hub.creations).toHaveLength(1);
  });

  test("sharing then goes through the existing path; its failure keeps the repository and the remote", async () => {
    const hub = github();
    const p = await project(hub);
    p.db.createCard({ title: "c", repoPath: p.repo });
    const { remote } = (await p.create()).body;
    const bare = join(temp(), "hub.git");
    await sh(p.repo, "config", `url.${bare}.insteadOf`, "git@github.com:boss/app-board.git");
    visibilityProbe.ask = async () => "private";
    new JournalSync(p.db, new Hlc("aaaaaaaaaaaa", () => 1_000_000), undefined, () => 1_000_000);
    const share = () => handleBoardRoute("/api/repos/share", new Request("http://x/api/repos/share", { method: "POST", body: JSON.stringify({ path: p.repo, remote }) }), p.ctx);
    expect((await share())!.status).toBe(409); // nothing at that address yet
    expect(p.db.repoShare(p.repo)).toBeNull();
    expect((await p.create()).body).toMatchObject({ ok: true, remote, created: false });
    await sh(p.repo, "init", "-q", "--bare", bare);
    expect((await share())!.status).toBe(200);
    expect(p.db.repoShare(p.repo)).toBe("board");
    expect(await sh(bare, "for-each-ref", "--format=%(refname:short)")).toBe("herdwise-board");
    expect(hub.creations).toHaveLength(1);
  });
});

describe("a repository that exists", () => {
  test("its address is checked, then connected once; nothing is created", async () => {
    const hub = github();
    const p = await project(hub);
    const paste = (address: unknown) => p.call("POST", "", { repo: p.repo, address });
    for (const bad of ["", "https://me:pw@git.home/x.git", "ext::sh -c id", "--upload-pack=x", "/tmp/x", 3]) expect((await paste(bad)).status).toBe(400);
    p.probe.answer = { ok: false, kind: "refused", error: "no" };
    expect(await paste("git@git.home:boss/board.git")).toMatchObject({ status: 409, body: { ok: false, kind: "unreadable" } });
    expect(await p.remotes()).toEqual(ORIGIN);
    p.probe.answer = { ok: true, board: false };
    for (let i = 0; i < 2; i++) expect((await paste("git@git.home:boss/board.git")).body).toEqual({ ok: true, remote: "board" });
    expect((await p.remotes()).board).toEqual(["git@git.home:boss/board.git"]);
    expect(p.probed).toHaveLength(2);
    expect(p.db.repoShare(p.repo)).toBeNull();
    expect(hub.creations).toEqual([]);
  });
});
