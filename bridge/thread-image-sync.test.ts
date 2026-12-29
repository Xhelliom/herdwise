import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitFreeEnv } from "../scripts/test-env.ts";

import { handleBoardRoute, type BoardContext } from "./board-routes.ts";
import { COMMENT_EVENT } from "./comments.ts";
import { BoardDb, PROJECT_COMMENT_EVENT, projectThreadKey } from "./db.ts";
import { deliverablesRoot } from "./deliverables.ts";
import { JOURNAL_FILE_RE, receiveJournal, sendJournal } from "./git.ts";
import { Hlc } from "./journal.ts";
import { FETCH_EVERY_MS, JournalSync, journalStatus } from "./journal-sync.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import { journalGitWithImages } from "./thread-image-sync.ts";
import { threadImageFile } from "./thread-images.ts";

// ADR 0081: a thread's images travel on the shared board's branch — two installations (two boards, two
// state dirs, two clones) over one bare remote in a temp dir.

const SNAP: EngineSnapshot = { agents: [], shellPanes: [], workspaces: [], tabs: [], bridge: "connected" };
/** A PNG's first bytes, then bytes that are no UTF-8: a text round-trip would mangle them. */
const png = (tail: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe, 0x80, 0x0d, 0x0a, tail]);
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

function sh(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { cwd, env: gitFreeEnv });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString();
}

function setup() {
  const root = mkdtempSync(join(tmpdir(), "thread-image-sync-"));
  const bare = join(root, "remote.git");
  sh(root, "init", "--bare", "-b", "main", bare);
  const clock = { t: 1_000_000 };
  const pair = (i: number, pairId: string) => {
    const repo = join(root, `clone${i}`);
    const stateDir = join(root, `state${i}`);
    mkdirSync(stateDir);
    sh(root, "clone", "-q", bare, repo);
    for (const [k, v] of [["user.email", `p${i}@t`], ["user.name", `p${i}`], ["commit.gpgsign", "false"], ["core.autocrlf", "true"]]) sh(repo, "config", k!, v!);
    let w = 1_000;
    const db = new BoardDb(":memory:", () => w++);
    db.setRepoListed(repo, true);
    const sync = new JournalSync(db, new Hlc(pairId, () => clock.t), journalGitWithImages(stateDir, db), () => clock.t);
    const call = (path: string, init?: RequestInit) =>
      handleBoardRoute(new URL(`http://x${path}`).pathname, new Request(`http://x${path}`, init), {
        db,
        engine: { current: () => ({ agents: [], shellPanes: [], workspaces: [], tabs: [] }) },
        cfg: { stateDir, boardRepoRoots: [join(stateDir, "no-scan-root")] },
        guard: () => null,
        json: (data: unknown, status = 200) => Response.json(data, { status }),
        text: (body: string, status: number) => new Response(body, { status }),
        audit: { record: () => {} },
        session: "s",
        device: null,
      } as unknown as BoardContext) as Promise<Response>;
    return {
      db, repo, stateDir,
      share: () => db.setRepoShare(repo, "origin"),
      tick: () => ((clock.t += FETCH_EVERY_MS), sync.update(SNAP)),
      attach: async (bytes: Uint8Array<ArrayBuffer>, name = "a.png") =>
        ((await (await call(`/api/project/images?repo=${encodeURIComponent(repo)}&name=${name}`, { method: "POST", body: bytes })).json()) as { url: string }).url,
      say: (text: string) => db.recordEvent(projectThreadKey(repo), PROJECT_COMMENT_EVENT, { by: `p${i}@t`, as: "person", text, mentions: [] }),
      texts: () => db.listEvents(projectThreadKey(repo)).map((e) => (e.payload as { text: string }).text),
      get: (url: string) => call(`${url}?repo=${encodeURIComponent(repo)}`),
    };
  };
  return { root, bare, a: pair(0, "aaaaaaaaaaaa"), b: pair(1, "bbbbbbbbbbbb") };
}
const treeOf = (bare: string) => sh(bare, "ls-tree", "-r", "--name-only", "herdwise-board").split("\n").filter(Boolean);
const body = async (r: Response) => new Uint8Array(await r.arrayBuffer());

test("an image sent by one pair is read by the other, from the board's branch only, in its line's commit", async () => {
  const { bare, a, b } = setup();
  a.share();
  b.share();
  const url = await a.attach(png(1));
  a.say(`regarde ![vue](${url})`);
  await a.tick();
  expect(sh(bare, "for-each-ref", "--format=%(refname)").trim()).toBe("refs/heads/herdwise-board");
  expect(sh(bare, "rev-list", "--count", "herdwise-board").trim()).toBe("1");
  expect(treeOf(bare)).toContain(`discussions/${sha(png(1))}.png`);

  await b.tick();
  expect(b.texts()).toEqual([`regarde ![vue](${url})`]);
  // Already a file here, before anyone opens it: what a mentioned agent is told to read.
  expect(threadImageFile(b.stateDir, b.repo, url.split("/").pop()!)).not.toBeNull();
  const got = await b.get(url);
  expect(got.headers.get("content-type")).toBe("image/png");
  expect(await body(got)).toEqual(png(1));
});

test("the same image on both sides is one file, and neither pair is stuck", async () => {
  const { bare, a, b } = setup();
  a.share();
  b.share();
  const url = await a.attach(png(2));
  expect(await b.attach(png(2))).toBe(url);
  a.say(`![a](${url})`);
  b.say(`![b](${url})`);
  // Both start from the same remote state: one push is refused, then united on the next tick.
  await Promise.all([a.tick(), b.tick()]);
  for (const p of [a, b, a, b]) await p.tick();
  expect(treeOf(bare).filter((p) => p.startsWith("discussions/"))).toHaveLength(1);
  for (const p of [a, b]) {
    expect(p.texts().sort()).toEqual([`![a](${url})`, `![b](${url})`]);
    expect(p.db.journalUnsent(p.repo)).toBe(0);
  }
});

test("a deliverable a message cites travels by its content, and is read where it does not exist", async () => {
  const { bare, a, b } = setup();
  a.share();
  b.share();
  const publish = (p: typeof a, repoPath: string, name: string, bytes: Uint8Array) => {
    const card = p.db.createCard({ title: "c", repoPath });
    const dir = join(deliverablesRoot(p.stateDir), card.id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), bytes);
    return { card, url: `/api/cards/${card.id}/deliverables/${name.replaceAll(" ", "%20")}` };
  };
  const shot = publish(a, a.repo, "rendu final.png", png(3));
  // A card of a repo that is not shared: nothing of it leaves, even cited here.
  const foreign = publish(a, "/r/private", "secret.png", png(4));
  // Named an image, and is not one.
  const fake = publish(a, a.repo, "page.png", new TextEncoder().encode("<svg onload=alert(1)>"));
  a.db.recordEvent(shot.card.id, COMMENT_EVENT, { by: "p0@t", as: "agent", text: `![rendu](${shot.url}) ![x](${foreign.url}) ![y](${fake.url})`, mentions: [] });
  await a.tick();
  await b.tick();

  expect(treeOf(bare).filter((p) => p.startsWith("discussions/"))).toEqual([`discussions/${sha(png(3))}.png`]);
  const there = b.db.listEventsOf(shot.card.id, [COMMENT_EVENT]).map((e) => (e.payload as { text: string }).text);
  const url = `/api/project/images/${sha(png(3))}.png`;
  expect(there).toEqual([`![rendu](${url}) ![x](${foreign.url}) ![y](${fake.url})`]);
  expect(await body(await b.get(url))).toEqual(png(3));
});

test("an image whose name lies about its type travels under its real one", async () => {
  const { bare, a, b } = setup();
  a.share();
  b.share();
  a.say(`![5 $& $1](${await a.attach(png(5), "a.jpg")})`);
  await a.tick();
  await b.tick();
  expect(treeOf(bare)).toContain(`discussions/${sha(png(5))}.png`);
  expect(b.texts()).toEqual([`![5 $& $1](/api/project/images/${sha(png(5))}.png)`]);
});

test("what a peer falsified is refused: content, type, symlink; the message keeps its caption", async () => {
  const { root, bare, a, b } = setup();
  a.share();
  b.share();
  const html = new TextEncoder().encode("<script>alert(1)</script>");
  const honest = `${"0".repeat(63)}1.png`;
  const planted: Record<string, Uint8Array> = {
    [honest]: png(6), // not this content's hash
    [`${sha(html)}.png`]: html, // the right hash, no image
    [`${sha(png(7))}.gif`]: png(7), // an image, of another type than it says
  };
  a.say(Object.keys(planted).map((n) => `![${n[0]}](/api/project/images/${n})`).join(" "));
  await a.tick();

  const evil = join(root, "evil");
  sh(root, "clone", "-q", "-b", "herdwise-board", bare, evil);
  mkdirSync(join(evil, "discussions"));
  for (const [name, bytes] of Object.entries(planted)) writeFileSync(join(evil, "discussions", name), bytes);
  sh(evil, "add", "-A");
  sh(evil, "-c", "user.email=e@t", "-c", "user.name=e", "commit", "-qm", "x");
  sh(evil, "push", "-q");

  await b.tick();
  expect(b.texts()).toHaveLength(1);
  for (const name of Object.keys(planted)) {
    expect(threadImageFile(b.stateDir, b.repo, name)).toBeNull();
    expect((await b.get(`/api/project/images/${name}`)).status).toBe(404);
  }
});

test("a repo that is not shared pushes nothing, and its missing image is not looked for in git", async () => {
  const { bare, a } = setup();
  const url = await a.attach(png(8));
  a.say(`![vue](${url})`);
  await a.tick();
  expect(sh(bare, "for-each-ref").trim()).toBe("");
  expect((await a.get(url)).status).toBe(200);

  // Shared once, then stopped: what the refs still hold is not served any more.
  a.share();
  const other = await a.attach(png(9));
  a.say(`![vue](${other})`);
  await a.tick();
  const file = threadImageFile(a.stateDir, a.repo, other.split("/").pop()!)!;
  renameSync(file, `${file}.gone`);
  a.db.setRepoShare(a.repo, null);
  expect((await a.get(other)).status).toBe(404);
});

test("offline: the message waits with its image, and both go when the remote is back", async () => {
  const { bare, a, b } = setup();
  a.share();
  b.share();
  sh(a.repo, "remote", "set-url", "origin", "https://127.0.0.1:1/off.git");
  const url = await a.attach(png(10));
  a.say(`![vue](${url})`);
  await a.tick();
  expect(journalStatus(a.db, a.repo)).toMatchObject({ offline: true });
  expect(a.db.journalUnsent(a.repo)).toBe(1);

  sh(a.repo, "remote", "set-url", "origin", bare);
  await a.tick();
  await b.tick();
  expect(a.db.journalUnsent(a.repo)).toBe(0);
  expect(await body(await b.get(url))).toEqual(png(10));
});

test("an image gone from this machine does not hold the messages", async () => {
  const { a, b } = setup();
  a.share();
  b.share();
  a.say(`![perdue](/api/project/images/${"c".repeat(64)}.png)`);
  a.say("la suite");
  await a.tick();
  await b.tick();
  expect(b.texts()).toContain("la suite");
  expect(b.texts()).toHaveLength(2);
});

test("a version that knows nothing of discussions/ reads the lines, and keeps the folder when it writes", async () => {
  const { bare, a, b } = setup();
  a.share();
  a.say(`![vue](${await a.attach(png(11))})`);
  await a.tick();
  const path = `discussions/${sha(png(11))}.png`;
  expect(JOURNAL_FILE_RE.test(path)).toBe(false);

  // The journal's own plumbing, called as an older version calls it: no images.
  const r = await receiveJournal(b.repo, "origin");
  expect(r.ok && r.entries.map((e) => e.entity)).toEqual(["project"]);
  const line = { entity: "project", event: { v: 1 as const, hlc: "0000001000000.0001.bbbbbbbbbbbb", type: PROJECT_COMMENT_EVENT, by: "p1@t", fields: { ts: 1, payload: { text: "ok" } } } };
  expect(await sendJournal(b.repo, "origin", "bbbbbbbbbbbb", [line])).toEqual({ ok: true, pushed: true });
  expect(treeOf(bare)).toEqual([path, "project/aaaaaaaaaaaa.jsonl", "project/bbbbbbbbbbbb.jsonl"]);
});

test("a message received before this machine knew how to read images shows them when opened", async () => {
  const { a, b } = setup();
  a.share();
  b.share();
  const url = await a.attach(png(12));
  a.say(`![vue](${url})`);
  await a.tick();
  await receiveJournal(b.repo, "origin"); // the old version fetched, and stored no image
  expect(threadImageFile(b.stateDir, b.repo, url.split("/").pop()!)).toBeNull();
  expect(await body(await b.get(url))).toEqual(png(12));
  expect(existsSync(threadImageFile(b.stateDir, b.repo, url.split("/").pop()!)!)).toBe(true);
  expect(new Uint8Array(readFileSync(threadImageFile(b.stateDir, b.repo, url.split("/").pop()!)!))).toEqual(png(12));
});
