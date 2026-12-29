import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitFreeEnv } from "../scripts/test-env.ts";

import { handleBoardRoute } from "./board-routes.ts";
import { COMMENT_EVENT } from "./comments.ts";
import { BoardDb, PROJECT_COMMENT_EVENT, projectThreadKey } from "./db.ts";
import { Hlc } from "./journal.ts";
import { FETCH_EVERY_MS, JournalSync, journalStatus } from "./journal-sync.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import { journalGitWithImages } from "./thread-image-sync.ts";
import { threadImagesDir } from "./thread-images.ts";

// ADR 0092: a shared board changing remote — one installation, real bare remotes in a temp dir.

const SNAP: EngineSnapshot = { agents: [], shellPanes: [], workspaces: [], tabs: [], bridge: "connected" };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe, 0x80, 7]);

function sh(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { cwd, env: gitFreeEnv });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString();
}

/** Every object a bare repo holds, reachable or not: nothing may hide in one no branch shows. */
const objects = (bare: string) => sh(bare, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)").split("\n").filter(Boolean);
const content = (bare: string) => objects(bare).map((o) => sh(bare, "cat-file", "-p", o)).join("\n");
const commits = (bare: string) => sh(bare, "rev-list", "--all").split("\n").filter(Boolean);
const files = (bare: string) => sh(bare, "ls-tree", "-r", "--name-only", "herdwise-board").split("\n").filter(Boolean);

/** A board shared on `old`, with a past: a comment on a card, a project message with an image. `next` is empty. */
async function setup() {
  const root = mkdtempSync(join(tmpdir(), "journal-remote-"));
  const old = join(root, "old.git");
  const next = join(root, "next.git");
  for (const bare of [old, next]) sh(root, "init", "--bare", "-b", "main", bare);
  const repo = join(root, "clone");
  const stateDir = join(root, "state");
  mkdirSync(stateDir);
  sh(root, "clone", "-q", "-o", "old", old, repo);
  sh(repo, "remote", "add", "next", next);
  for (const [k, v] of [["user.email", "me@t"], ["user.name", "me"], ["commit.gpgsign", "false"]]) sh(repo, "config", k!, v!);
  const clock = { t: 1_000_000 };
  let w = 1_000;
  const db = new BoardDb(":memory:", () => w++);
  db.setRepoListed(repo, true);
  const sync = new JournalSync(db, new Hlc("aaaaaaaaaaaa", () => clock.t), journalGitWithImages(stateDir, db), () => clock.t);
  const call = async (method: string, path: string, body?: BodyInit, headers: Record<string, string> = {}) =>
    (await handleBoardRoute(path.split("?")[0]!, new Request(`http://x${path}`, { method, body, headers }), {
      db, engine: { current: () => SNAP }, cfg: { stateDir, boardRepoRoots: [join(stateDir, "none")] }, audit: { record: () => {} }, session: "s", device: null, guard: () => null,
      json: (data: unknown, status = 200) => Response.json(data, { status }),
      text: (text: string, status: number) => new Response(text, { status }),
    } as never))!;
  const share = async (remote: string | null, history?: string, headers?: Record<string, string>) => {
    clock.t += 1;
    const r = await call("POST", "/api/repos/share", JSON.stringify({ path: repo, remote, history }), headers);
    const text = await r.text();
    return { status: r.status, body: r.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text };
  };
  const tick = () => ((clock.t += FETCH_EVERY_MS), sync.update(SNAP));
  const say = (text: string) => db.recordEvent(projectThreadKey(repo), PROJECT_COMMENT_EVENT, { by: "me@t", as: "person", text, mentions: [] });

  const card = db.createCard({ title: "the card", repoPath: repo });
  db.createPhase({ repoPath: repo, name: "the phase" });
  db.putRoadmap(repo, { vision: "the vision", items: [] }, 0);
  expect((await share("old")).body).toMatchObject({ ok: true });
  const image = ((await (await call("POST", `/api/project/images?repo=${encodeURIComponent(repo)}&name=a.png`, PNG)).json()) as { url: string }).url;
  say(`OLD-MESSAGE ![shot](${image})`);
  db.recordEvent(card.id, COMMENT_EVENT, { by: "me@t", as: "person", text: "OLD-COMMENT", mentions: [] });
  db.patchCard(card.id, { title: "the card, renamed" });
  await tick();
  expect(content(old)).toContain("OLD-MESSAGE");
  expect(files(old).some((f) => f.startsWith("discussions/"))).toBe(true);
  return {
    root, old, next, repo, stateDir, db, card, image, share, tick, say, sync,
    seen: async (remote: string) => (await call("GET", `/api/repos/share?repo=${encodeURIComponent(repo)}&remote=${remote}`)).json(),
    /** The old discussions, as this machine shows them. */
    readable: async () => {
      expect(db.listEvents(projectThreadKey(repo)).map((e) => (e.payload as { text: string }).text)).toContain(`OLD-MESSAGE ![shot](${image})`);
      expect(db.listEventsOf(card.id, [COMMENT_EVENT])).toHaveLength(1);
      const got = await call("GET", `${image}?repo=${encodeURIComponent(repo)}`);
      expect(new Uint8Array(await got.arrayBuffer())).toEqual(PNG);
    },
  };
}

test("« À partir de maintenant » : the board goes, nothing of the old remote does", async () => {
  const s = await setup();
  const before = commits(s.old);
  await s.share(null);
  expect((await s.share("next", "now")).body).toMatchObject({ ok: true, existed: false, imported: 3, pushed: true, error: null });

  const clean = () => {
    const all = content(s.next);
    expect(all).not.toContain("OLD-");
    expect(files(s.next).filter((f) => f.startsWith("discussions/"))).toEqual([]);
    expect(commits(s.next).filter((c) => before.includes(c))).toEqual([]);
    return all;
  };
  for (const kept of ["the card, renamed", "the phase", "the vision"]) expect(clean()).toContain(kept);
  expect(commits(s.next)).toHaveLength(1);

  // The syncs after it carry what is new, and still nothing of the past.
  s.say("NEW-MESSAGE");
  await s.tick();
  await s.tick();
  expect(clean()).toContain("NEW-MESSAGE");
  expect(journalStatus(s.db, s.repo)).toMatchObject({ unsent: 0, error: null, rewritten: false });

  expect(commits(s.old)).toEqual(before);
  await s.readable();
  // Even an image this machine only had in the old remote's refs.
  rmSync(threadImagesDir(s.stateDir, s.repo), { recursive: true });
  await s.readable();
});

test("« À partir de maintenant » without a stop: what was waiting for the old remote does not go to the new one", async () => {
  const s = await setup();
  s.say("OLD-UNSENT");
  expect((await s.share("next", "now")).body).toMatchObject({ ok: true, pushed: true });
  await s.tick();
  expect(content(s.next)).not.toContain("OLD-");
  await s.readable();
});

test("the old branch of before Herdwise does not go either", async () => {
  const s = await setup();
  sh(s.old, "update-ref", "refs/heads/collie-board", "herdwise-board");
  s.say("OLD-LATER");
  await s.tick();
  await s.share(null);
  expect((await s.share("next", "now")).body).toMatchObject({ ok: true, pushed: true });
  await s.tick();
  expect(content(s.next)).not.toContain("OLD-");
});

test("« Tout l'historique » : every commit, message and image is on the new remote at once", async () => {
  const s = await setup();
  await s.share(null);
  expect((await s.share("next", "all")).body).toMatchObject({ ok: true, existed: false, error: null });
  const all = content(s.next);
  for (const kept of ["the card, renamed", "OLD-MESSAGE", "OLD-COMMENT"]) expect(all).toContain(kept);
  expect(files(s.next)).toEqual(files(s.old));
  expect(commits(s.next)).toEqual(expect.arrayContaining(commits(s.old)));
  await s.readable();
});

test("without the choice the change is refused with its reason, and nothing moves; the same remote asks nothing", async () => {
  const s = await setup();
  for (const stopped of [false, true]) {
    if (stopped) await s.share(null);
    const no = await s.share("next");
    expect(no).toMatchObject({ status: 409, body: { ok: false, kind: "history" } });
    expect(no.body.error).toContain("another remote");
    expect(s.db.repoShare(s.repo)).toBe(stopped ? null : "old");
    expect(objects(s.next)).toEqual([]);
  }
  expect((await s.share("next", "some")).status).toBe(400);
  expect((await s.share("next", "now", { "x-herdwise-pane": "p1" })).status).toBe(403);
  expect(objects(s.next)).toEqual([]);

  expect(await s.seen("next")).toMatchObject({ moves: true });
  expect(await s.seen("old")).toMatchObject({ moves: false });
  expect((await s.share("old")).body).toMatchObject({ ok: true, existed: true, imported: 0 });
  // The same name on another address is another remote.
  await s.share(null);
  sh(s.repo, "remote", "set-url", "old", s.next);
  expect(await s.share("old")).toMatchObject({ status: 409, body: { kind: "history" } });
});

test("a share older than the note: its remote is known once stopped, and unknown it is asked", async () => {
  const s = await setup();
  sh(s.repo, "update-ref", "-d", "refs/collie-board/on");
  expect(await s.seen("old")).toMatchObject({ moves: false });
  expect(await s.seen("next")).toMatchObject({ moves: true });
  await s.share(null);
  expect((await s.share("old")).body).toMatchObject({ ok: true });
  await s.share(null);
  sh(s.repo, "update-ref", "-d", "refs/collie-board/on");
  expect(await s.share("old")).toMatchObject({ status: 409, body: { kind: "history" } });
});

test("an unreachable new remote changes nothing: the old share goes on", async () => {
  const s = await setup();
  const refs = () => sh(s.repo, "for-each-ref", "refs/collie-board/journal", "refs/collie-board/remote", "refs/collie-board/on");
  const before = refs();
  rmSync(s.next, { recursive: true });
  expect((await s.share("next", "now")).body).toMatchObject({ ok: false });
  expect(refs()).toBe(before);
  expect(s.db.repoShare(s.repo)).toBe("old");
  s.say("still here");
  await s.tick();
  expect(content(s.old)).toContain("still here");
});

test("a new remote that already has a board: rebuilt from it, the unknown cards added, no old discussion sent", async () => {
  for (const history of ["now", "all"]) {
    const s = await setup();
    const peer = join(s.root, "peer");
    sh(s.root, "clone", "-q", s.next, peer);
    for (const [k, v] of [["user.email", "peer@t"], ["user.name", "peer"], ["commit.gpgsign", "false"]]) sh(peer, "config", k!, v!);
    const db = new BoardDb(":memory:");
    const theirs = db.createCard({ title: "theirs", repoPath: peer });
    expect(await new JournalSync(db, new Hlc("bbbbbbbbbbbb", () => 1_000_000)).activate(peer, "origin", async () => "b")).toMatchObject({ ok: true });
    new JournalSync(s.db, new Hlc("aaaaaaaaaaaa", () => 2_000_000), journalGitWithImages(s.stateDir, s.db), () => 2_000_000);

    expect(await s.seen("next")).toMatchObject({ moves: true, branch: true });
    expect((await s.share("next", history)).body).toMatchObject({ ok: true, existed: true, imported: 3, pushed: true });
    expect(s.db.getCard(theirs.id)).toMatchObject({ title: "theirs", repoPath: s.repo });
    expect(content(s.next)).toContain("the card, renamed");
    expect(content(s.next)).not.toContain("OLD-");
    await s.readable();
  }
});

test("a sync still in flight at the stop holds the next activation back", async () => {
  const s = await setup();
  s.say("OLD-LATER");
  const flying = s.tick();
  await s.share(null);
  expect((await s.share("next", "now")).body).toMatchObject({ ok: false });
  await flying;
  expect((await s.share("next", "now")).body).toMatchObject({ ok: true });
  expect(content(s.next)).not.toContain("OLD-");
});
