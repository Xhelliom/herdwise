import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitFreeEnv } from "../scripts/test-env.ts";

import { claimHolder } from "./claim.ts";
import { BoardDb, PROJECT_COMMENT_EVENT, projectThreadKey } from "./db.ts";
import { forgetJournal, gitRemotes, gitUserEmail, journalBranchOn, ownJournal, receiveJournal, runGit, sendJournal, type GitRunner } from "./git.ts";
import { Hlc } from "./journal.ts";
import { FETCH_EVERY_MS, JournalSync, journalStatus, SEND_EVERY_MS, type JournalGit } from "./journal-sync.ts";
import type { EngineSnapshot } from "./state-engine.ts";

// ADR 0080: the shared board moves from `collie-board` to `herdwise-board` — two machines, two
// boards, one bare remote in a temp dir. An old machine is the same sync on a runner that knows only
// the old branch and signs nothing, which is what the previous version did.

const A = "aaaaaaaaaaaa";
const B = "bbbbbbbbbbbb";
const SNAP: EngineSnapshot = { agents: [], shellPanes: [], workspaces: [], tabs: [], bridge: "connected" };
// Real git repos pushing to each other, slow on a loaded machine.
const REAL_GIT_MS = 30_000;

const spawn = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", ...args], { cwd, env: gitFreeEnv });
function sh(cwd: string, ...args: string[]): string {
  const r = spawn(cwd, ...args);
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
}

const oldRunner: GitRunner = async (args, cwd, input) => {
  if (args.some((a) => a.includes("refs/heads/collie-board"))) return { ok: false, stdout: "", stderr: "fatal: couldn't find remote ref refs/heads/collie-board" };
  const old = args.map((a) => a.replace("refs/heads/herdwise-board", "refs/heads/collie-board"));
  const m = old.indexOf("-m");
  if (m > 0) old[m + 1] = old[m + 1]!.split("\n")[0]!;
  return runGit(old, cwd, input);
};
const gitOn = (run: GitRunner): JournalGit => ({
  receive: (repo, remote) => receiveJournal(repo, remote, run),
  send: (repo, remote, pair, outbox, message) => sendJournal(repo, remote, pair, outbox, run, message),
  email: (repo) => gitUserEmail(repo),
  remotes: (repo) => gitRemotes(repo),
  forget: (repo) => forgetJournal(repo),
  moves: async () => false,
  note: async () => {},
  setAside: async () => async () => {},
  publish: async () => ({ ok: true }),
  own: (repo, pair) => ownJournal(repo, pair),
  people: async () => [],
});

function setup(n: number) {
  const root = mkdtempSync(join(tmpdir(), "journal-move-"));
  const bare = join(root, "remote.git");
  sh(root, "init", "--bare", "-b", "main", bare);
  const clones = Array.from({ length: n }, (_, i) => {
    const dir = join(root, `clone${i}`);
    sh(root, "clone", "-q", bare, dir);
    sh(dir, "config", "user.email", `p${i}@t`);
    sh(dir, "config", "user.name", `p${i}`);
    sh(dir, "config", "commit.gpgsign", "false");
    return dir;
  });
  return { root, bare, clones };
}

/** One machine on its clone; `upgrade()` restarts it on today's code, same board and same clone. */
function machine(repo: string, pair: string, clock: { t: number }, old = false) {
  let w = 1_000;
  const db = new BoardDb(":memory:", () => w++);
  db.setRepoShare(repo, "origin");
  const start = (o: boolean) => new JournalSync(db, new Hlc(pair, () => clock.t), gitOn(o ? oldRunner : runGit), () => clock.t);
  const m = {
    db, repo, sync: start(old),
    upgrade: () => void (m.sync = start(false)),
    /** One tick, past the fetch throttle. */
    tick: () => ((clock.t += FETCH_EVERY_MS), m.sync.update(SNAP)),
    titles: () => db.listCards().map((c) => c.title).sort(),
  };
  return m;
}

const has = (bare: string, branch: string) => spawn(bare, "rev-parse", "--verify", "-q", `refs/heads/${branch}`).exitCode === 0;
const lines = (bare: string, branch: string) =>
  sh(bare, "ls-tree", "-r", "--name-only", branch).split("\n").flatMap((f) => sh(bare, "show", `${branch}:${f}`).split("\n").map((l) => `${f} ${l}`)).sort();

/** Two old machines sharing a board, each with a card and a message, both having read everything. */
async function shared() {
  const s = setup(2);
  const [a, b] = s.clones as [string, string];
  const clock = { t: 1_000_000 };
  const pa = machine(a, A, clock, true);
  const pb = machine(b, B, clock, true);
  const ca = pa.db.createCard({ title: "from A", repoPath: a, status: "ready" });
  pa.db.recordEvent(ca.id, "card.comment", { by: "p0@t", as: "person", text: "hello" });
  await pa.tick();
  pb.db.createCard({ title: "from B", repoPath: b });
  pb.db.recordEvent(projectThreadKey(b), PROJECT_COMMENT_EVENT, { by: "p1@t", as: "person", text: "all" });
  await pb.tick();
  await pa.tick();
  expect(pa.titles()).toEqual(["from A", "from B"]);
  expect(has(s.bare, "herdwise-board")).toBe(false);
  return { ...s, a, b, clock, pa, pb, card: ca.id };
}

describe("the shared board moves to herdwise-board (ADR 0080)", () => {
  test("a new project creates herdwise-board only", async () => {
    const { bare, clones } = setup(1);
    const pa = machine(clones[0]!, A, { t: 1_000_000 });
    pa.db.createCard({ title: "new", repoPath: clones[0]! });
    await pa.tick();
    expect(sh(bare, "for-each-ref", "--format=%(refname:short)", "refs/heads")).toBe("herdwise-board");
    expect(journalStatus(pa.db, pa.repo)).toMatchObject({ unsent: 0, error: null, outdated: false });
  }, REAL_GIT_MS);

  test("migration: same history, not a line lost or rewritten, no « branche réécrite », even with nothing to send", async () => {
    const { bare, a, b, pa, pb, card } = await shared();
    const before = lines(bare, "collie-board");
    const tip = sh(bare, "rev-parse", "collie-board");

    pa.upgrade();
    await pa.tick(); // nothing to send
    expect(journalStatus(pa.db, a)).toMatchObject({ rewritten: false, unsent: 0, error: null, outdated: false });
    expect(sh(bare, "rev-parse", "herdwise-board^")).toBe(tip);
    expect(lines(bare, "herdwise-board")).toEqual(before);
    expect(sh(bare, "rev-parse", "collie-board")).toBe(tip); // left as it was

    pb.upgrade();
    await pb.tick();
    expect(journalStatus(pb.db, b)).toMatchObject({ rewritten: false, error: null });
    pb.db.createCard({ title: "after", repoPath: b });
    await pb.tick();
    await pa.tick();
    for (const m of [pa, pb]) {
      expect(m.titles()).toEqual(["after", "from A", "from B"]);
      expect(m.db.listEventsOf(card, ["card.comment"])).toHaveLength(1);
      expect(m.db.listEventsOf(projectThreadKey(m.repo), [PROJECT_COMMENT_EVENT])).toHaveLength(1);
    }
    expect(sh(bare, "rev-parse", "collie-board")).toBe(tip);

    // Settled: a tick with nothing new pushes nothing.
    const settled = sh(bare, "rev-parse", "herdwise-board");
    await pa.tick();
    await pb.tick();
    expect(sh(bare, "rev-parse", "herdwise-board")).toBe(settled);
  }, REAL_GIT_MS);

  test("an old machine writing during the transition is always read, and signalled until it is updated", async () => {
    const { bare, a, b, pa, pb } = await shared();
    pa.upgrade();
    pa.db.createCard({ title: "A on the new branch", repoPath: a });
    await pa.tick();
    pb.db.createCard({ title: "B still on the old one", repoPath: b });
    await pb.tick();
    expect(pb.titles()).not.toContain("A on the new branch"); // not before its update

    await pa.tick();
    expect(pa.titles()).toContain("B still on the old one");
    expect(journalStatus(pa.db, a)).toMatchObject({ rewritten: false, error: null, outdated: true });
    expect(lines(bare, "herdwise-board")).toEqual(expect.arrayContaining(lines(bare, "collie-board")));
    await pa.tick();
    expect(journalStatus(pa.db, a)!.outdated).toBe(true); // absorbed, but B is still an old machine

    // B writes once more on the old branch, then is updated: its last known state is not an ancestor
    // of herdwise-board, and that is no rewrite.
    pb.db.createCard({ title: "B's last on the old one", repoPath: b });
    await pb.tick();
    pb.upgrade();
    await pb.tick();
    expect(journalStatus(pb.db, b)).toMatchObject({ rewritten: false, error: null, unsent: 0 });
    await pa.tick();
    expect(pa.titles()).toEqual(["A on the new branch", "B still on the old one", "B's last on the old one", "from A", "from B"]);
    expect(pb.titles()).toEqual(pa.titles());
    expect(journalStatus(pa.db, a)!.outdated).toBe(false);
  }, REAL_GIT_MS);

  test("both migrate at once: one branch, every line", async () => {
    const { bare, a, b, pa, pb } = await shared();
    pa.upgrade();
    pb.upgrade();
    pa.db.createCard({ title: "A2", repoPath: a });
    pb.db.createCard({ title: "B2", repoPath: b });
    await Promise.all([pa.tick(), pb.tick()]);
    for (let i = 0; i < 2; i++) {
      await pa.tick();
      await pb.tick();
    }
    expect(pa.titles()).toEqual(["A2", "B2", "from A", "from B"]);
    expect(pb.titles()).toEqual(pa.titles());
    expect(lines(bare, "herdwise-board")).toEqual(expect.arrayContaining(lines(bare, "collie-board")));
    for (const m of [pa, pb]) expect(journalStatus(m.db, m.repo)).toMatchObject({ rewritten: false, unsent: 0, error: null });
  }, REAL_GIT_MS);

  test("unreachable: nothing migrates, then it resumes", async () => {
    const { bare, a, pa } = await shared();
    pa.upgrade();
    sh(a, "remote", "set-url", "origin", "https://127.0.0.1:1/nowhere.git");
    pa.db.createCard({ title: "offline", repoPath: a });
    await pa.tick();
    expect(journalStatus(pa.db, a)).toMatchObject({ offline: true, rewritten: false });
    expect(has(bare, "herdwise-board")).toBe(false);
    sh(a, "remote", "set-url", "origin", bare);
    await pa.tick();
    expect(journalStatus(pa.db, a)).toMatchObject({ offline: false, unsent: 0, error: null });
    expect(lines(bare, "herdwise-board").length).toBeGreaterThan(lines(bare, "collie-board").length);
  }, REAL_GIT_MS);

  test("a pair that may not push keeps reading collie-board, and is not called read-only for it", async () => {
    const { bare, a, b, pa, pb } = await shared();
    // The remote refuses the new branch only: the old machine still writes.
    writeFileSync(join(bare, "hooks", "update"), "#!/bin/sh\n[ \"$1\" = refs/heads/herdwise-board ] && { echo 'protected branch' >&2; exit 1; }\nexit 0\n", { mode: 0o755 });
    pa.upgrade();
    await pa.tick();
    pb.db.createCard({ title: "B goes on", repoPath: b });
    await pb.tick();
    await pa.tick();
    expect(pa.titles()).toContain("B goes on");
    expect(has(bare, "herdwise-board")).toBe(false);
    expect(journalStatus(pa.db, a)).toMatchObject({ readOnly: null, error: null, rewritten: false });
    // A write of its own is what makes it read-only, as before.
    pa.db.createCard({ title: "refused", repoPath: a });
    await pa.tick();
    expect(journalStatus(pa.db, a)!.readOnly).toContain("protected branch");
  }, REAL_GIT_MS);

  test("a herdwise-board that is no journal is neither read nor overwritten: a clear error", async () => {
    const { bare, a, pa } = await shared();
    writeFileSync(join(a, "code.txt"), "code\n");
    sh(a, "add", "code.txt");
    sh(a, "commit", "-qm", "code");
    sh(a, "push", "-q", "origin", "HEAD:refs/heads/herdwise-board");
    const foreign = sh(bare, "rev-parse", "herdwise-board");
    pa.upgrade();
    pa.db.createCard({ title: "waits", repoPath: a });
    await pa.tick();
    pa.sync.update(SNAP);
    expect(journalStatus(pa.db, a)).toMatchObject({ foreign: true, error: expect.stringContaining("not a shared board") });
    expect(journalStatus(pa.db, a)!.unsent).toBeGreaterThan(0);
    expect(sh(bare, "rev-parse", "herdwise-board")).toBe(foreign);
    // Renamed by the operator: the migration goes on by itself.
    sh(bare, "branch", "-m", "herdwise-board", "other");
    await pa.tick();
    expect(journalStatus(pa.db, a)).toMatchObject({ foreign: false, rewritten: false, unsent: 0, error: null });
    expect(lines(bare, "herdwise-board")).toEqual(expect.arrayContaining(lines(bare, "collie-board")));
  }, REAL_GIT_MS);

  test("collie-board deleted by the operator afterwards: nothing misses it, nothing recreates it", async () => {
    const { bare, a, b, pa, pb } = await shared();
    pa.upgrade();
    await pa.tick();
    // B's last write on the old branch is read by A, then the branch goes before B is updated.
    pb.db.createCard({ title: "B's last", repoPath: b });
    await pb.tick();
    await pa.tick();
    sh(bare, "update-ref", "-d", "refs/heads/collie-board");
    pb.upgrade();
    pb.db.createCard({ title: "B2", repoPath: b });
    await pb.tick();
    await pa.tick();
    for (const m of [pa, pb]) {
      expect(m.titles()).toEqual(["B's last", "B2", "from A", "from B"]);
      expect(journalStatus(m.db, m.repo)).toMatchObject({ rewritten: false, unsent: 0, error: null, outdated: false });
      expect(spawn(m.repo, "rev-parse", "-q", "--verify", "refs/collie-board/legacy").exitCode).not.toBe(0);
    }
    expect(has(bare, "collie-board")).toBe(false);
    expect(await journalBranchOn(a, "origin")).toBe(true);
  }, REAL_GIT_MS);

  test("collie-board force-pushed to an older state before the migration is still a rewrite", async () => {
    const { bare, a, b, clock, pa, pb } = await shared();
    const old = sh(bare, "rev-parse", "collie-board");
    pb.db.createCard({ title: "dropped", repoPath: b });
    await pb.tick();
    await pa.tick();
    sh(bare, "update-ref", "refs/heads/collie-board", old);
    pa.upgrade();
    await pa.tick();
    expect(journalStatus(pa.db, a)!.rewritten).toBe(true);
    expect(has(bare, "herdwise-board")).toBe(false);
    clock.t += SEND_EVERY_MS;
    expect(await pa.sync.resend(a)).toMatchObject({ ok: true });
    expect(has(bare, "herdwise-board")).toBe(true);
  }, REAL_GIT_MS);
});

describe("claims during the transition (ADR 0080)", () => {
  test("a card an old machine took is refused at once, without waiting for the next fetch", async () => {
    const { a, b, pa, pb, card } = await shared();
    pa.upgrade();
    await pa.tick();
    expect(await pb.sync.claim(b, card)).toEqual({ ok: true });
    const r = await pa.sync.claim(a, card);
    expect(!r.ok && r.error).toMatch(/^taken by p1@t at/);
  }, REAL_GIT_MS);

  test("an old machine that cannot see the claim takes the card too: said once on the card", async () => {
    const { a, b, pa, pb, card } = await shared();
    pa.upgrade();
    await pa.tick();
    expect(await pa.sync.claim(a, card)).toEqual({ ok: true });
    expect(claimHolder(pb.db.getCard(card)!, B)).toBeNull();
    expect(await pb.sync.claim(b, card)).toEqual({ ok: true });
    await pa.tick();
    await pa.tick();
    expect(pa.db.listEventsOf(card, ["card.double_launch"]).map((e) => e.payload)).toMatchObject([{ by: "p1@t" }]);
  }, REAL_GIT_MS);

  test("two updated machines: one claim wins, even when it is the one that migrates", async () => {
    const { a, b, pa, pb, card } = await shared();
    pa.upgrade();
    pb.upgrade();
    const [ra, rb] = await Promise.all([pa.sync.claim(a, card), pb.sync.claim(b, card)]);
    expect([ra.ok, rb.ok].filter(Boolean)).toHaveLength(1);
  }, REAL_GIT_MS);
});
