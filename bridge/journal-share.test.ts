import { describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import * as fsp from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitFreeEnv } from "../scripts/test-env.ts";

import { parseBackup, restoreBackup } from "./backup.ts";
import { handleBoardRoute } from "./board-routes.ts";
import { BoardDb, PROJECT_COMMENT_EVENT, projectThreadKey } from "./db.ts";
import { Hlc } from "./journal.ts";
import { FETCH_EVERY_MS, JournalSync, journalStatus } from "./journal-sync.ts";
import { visibilityProbe } from "./remote-visibility.ts";
import type { EngineSnapshot } from "./state-engine.ts";

// ADR 0048 §1 and §6: sharing a repo's board is the operator's gesture — activation on an absent and
// on a present branch, deactivation, re-activation — against a bare remote in a temp dir.

const A = "aaaaaaaaaaaa";
const B = "bbbbbbbbbbbb";
const SNAP: EngineSnapshot = { agents: [], shellPanes: [], workspaces: [], tabs: [], bridge: "connected" };

function sh(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { cwd, env: gitFreeEnv });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString();
}

function setup(n: number) {
  const root = mkdtempSync(join(tmpdir(), "journal-share-"));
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

/** An installation NOT shared: a board with cards of its own, and its consumer. */
function install(repo: string, pairId: string, clock: { t: number }) {
  let w = 1_000;
  const db = new BoardDb(":memory:", () => w++);
  const sync = new JournalSync(db, new Hlc(pairId, () => clock.t), undefined, () => clock.t);
  const backups: string[] = [];
  const backup = async () => {
    // What the backup sees is the board before anything was fetched or imported.
    backups.push(JSON.stringify(db.listCards().map((c) => c.title)));
    return `/backups/${backups.length}`;
  };
  return { db, sync, backups, activate: () => sync.activate(repo, "origin", backup), tick: () => sync.update(SNAP) };
}

const branchOf = (bare: string) => Bun.spawnSync(["git", "rev-parse", "--verify", "-q", "herdwise-board"], { cwd: bare, env: gitFreeEnv }).stdout.toString().trim();

describe("activation (§ 6)", () => {
  test("off by default: nothing is journaled before the gesture", () => {
    const db = new BoardDb(":memory:");
    db.createCard({ title: "local", repoPath: "/r/x" });
    expect(db.repoShare("/r/x")).toBeNull();
    expect(db.journalUnsent("/r/x")).toBe(0);
  });

  test("branch absent: backup first, every entity imported, one « import » commit pushed on an orphan branch", async () => {
    const { bare, clones } = setup(1);
    const a = clones[0]!;
    const pa = install(a, A, { t: 1_000_000 });
    pa.db.createCard({ title: "c1", repoPath: a });
    pa.db.createPhase({ repoPath: a, name: "P" });
    pa.db.putRoadmap(a, { vision: "v", items: [] }, 0);
    pa.db.createCard({ title: "elsewhere", repoPath: "/r/other" });

    const r = await pa.activate();
    expect(r).toEqual({ ok: true, backup: "/backups/1", existed: false, imported: 3, pushed: true, error: null });
    expect(pa.backups).toHaveLength(1);
    expect(pa.db.repoShare(a)).toBe("origin");
    expect(pa.db.journalUnsent(a)).toBe(0);
    expect(sh(bare, "log", "-1", "--format=%s", "herdwise-board")).toContain("import");
    expect(sh(bare, "rev-list", "--count", "herdwise-board").trim()).toBe("1");
    expect(sh(bare, "ls-tree", "-r", "--name-only", "herdwise-board").split("\n").filter(Boolean)).toHaveLength(3);
  });

  test("branch present: rebuilt from the journal, then the unknown local entities imported", async () => {
    const { clones } = setup(2);
    const [a, b] = clones as [string, string];
    const clock = { t: 1_000_000 };
    const pa = install(a, A, clock);
    const ca = pa.db.createCard({ title: "from A", repoPath: a });
    await pa.activate();

    const pb = install(b, B, clock);
    const cb = pb.db.createCard({ title: "from B", repoPath: b });
    clock.t += 1;
    const r = await pb.activate();
    expect(r).toMatchObject({ ok: true, existed: true, imported: 1, pushed: true });
    expect(pb.db.getCard(ca.id)).toMatchObject({ title: "from A", repoPath: b });

    clock.t += FETCH_EVERY_MS;
    await pa.tick();
    expect(pa.db.getCard(cb.id)).toMatchObject({ title: "from B", repoPath: a });
  });

  test("a remote the repo does not have is refused, and nothing is shared", async () => {
    const { clones } = setup(1);
    const pa = install(clones[0]!, A, { t: 1 });
    expect(await pa.sync.activate(clones[0]!, "nope", async () => "x")).toMatchObject({ ok: false });
    expect(pa.db.repoShare(clones[0]!)).toBeNull();
    expect(pa.backups).toHaveLength(0);
  });
});

describe("deactivation and re-activation (§ 6)", () => {
  test("stops, drops the outbox and journal_field, leaves the remote branch; re-activating lets the journal win", async () => {
    const { bare, clones } = setup(1);
    const a = clones[0]!;
    const clock = { t: 1_000_000 };
    const pa = install(a, A, clock);
    const card = pa.db.createCard({ title: "shared", repoPath: a });
    await pa.activate();
    const head = branchOf(bare);

    pa.db.patchCard(card.id, { title: "unsent" });
    const unsent = pa.db.journalUnsent(a);
    expect(unsent).toBeGreaterThan(0);
    expect(pa.sync.deactivate(a)).toBe(unsent);
    expect(pa.db.repoShare(a)).toBeNull();
    expect(pa.db.journalUnsent(a)).toBe(0);
    expect(journalStatus(pa.db, a)).toBeNull();
    expect(branchOf(bare)).toBe(head);

    // Edited while unshared: nothing journaled, and lost on re-activation — the backup kept it.
    pa.db.patchCard(card.id, { title: "edited offline" });
    expect(pa.db.journalUnsent(a)).toBe(0);
    clock.t += 1;
    expect(await pa.activate()).toMatchObject({ ok: true, existed: true, imported: 0 });
    expect(pa.backups.at(-1)).toContain("edited offline");
    expect(pa.db.getCard(card.id)!.title).toBe("shared");
  });
});

describe("re-activation keeps the history the journal does not know", () => {
  /** The history of a repo, ids included: a kept line is the same row, not a copy. */
  const history = (db: BoardDb) => {
    const d = db.dump() as Record<string, Record<string, unknown>[]>;
    return { event: d.event!, review: d.review! };
  };
  const comment = (db: BoardDb, repo: string, body: string) => db.recordEvent(projectThreadKey(repo), PROJECT_COMMENT_EVENT, { body, author: { as: "person" } });

  /** A card with a past from before the first share, one from while shared, and one from after the stop. */
  async function past() {
    const { root, bare, clones } = setup(1);
    const a = clones[0]!;
    const clock = { t: 1_000_000 };
    const pa = install(a, A, clock);
    const step = async (n: string) => {
      pa.db.setStatus(card.id, n === "before" ? "ready" : n === "shared" ? "working" : "review", "test");
      pa.db.recordEvent(card.id, "run.gate", { z: 1, a: { y: n, b: [1, 2] } });
      pa.db.createReview({ cardId: card.id, verdict: n, notes: n });
      comment(pa.db, a, n);
    };
    const card = pa.db.createCard({ title: "old", repoPath: a });
    await step("before");
    expect(await pa.activate()).toMatchObject({ ok: true });
    await step("shared");
    clock.t += FETCH_EVERY_MS;
    await pa.tick();
    expect(pa.db.journalUnsent(a)).toBe(0);
    return { root, bare, a, clock, pa, card, step };
  }
  const tree = (bare: string) => sh(bare, "grep", "-h", "", "herdwise-board");

  test("stop then re-activate, twice: every line stays, none is doubled, none is sent", async () => {
    const { bare, a, clock, pa, card, step } = await past();
    pa.sync.deactivate(a);
    await step("stopped");
    pa.db.patchCard(card.id, { title: "edited offline" });
    const want = history(pa.db);
    const remote = tree(bare);

    for (let i = 0; i < 2; i++) {
      clock.t += 1;
      expect(await pa.activate()).toMatchObject({ ok: true, existed: true, imported: 0 });
      expect(history(pa.db)).toEqual(want);
      // The card's fields still follow the journal.
      expect(pa.db.getCard(card.id)).toMatchObject({ title: "old", status: "working" });
      expect(pa.db.journalUnsent(a)).toBe(0);
      expect(tree(bare)).toBe(remote);
      pa.sync.deactivate(a);
    }
  });

  test("re-activate on another remote holding the same branch, without a stop", async () => {
    const { root, bare, a, clock, pa, card } = await past();
    const other = join(root, "other.git");
    sh(root, "clone", "-q", "--bare", bare, other);
    sh(a, "remote", "add", "other", other);
    const want = history(pa.db);
    const remote = tree(other);
    clock.t += 1;
    expect(await pa.sync.activate(a, "other", async () => "x")).toMatchObject({ ok: true, existed: true, imported: 0 });
    expect(pa.db.repoShare(a)).toBe("other");
    expect(history(pa.db)).toEqual(want);
    expect(pa.db.getCard(card.id)!.title).toBe("old");
    expect(tree(other)).toBe(remote);
  });
});

describe("/api/repos/share — the operator's route", () => {
  const ctx = (db: BoardDb, stateDir: string) =>
    ({
      db,
      cfg: { stateDir },
      audit: { record: () => {} },
      session: "default",
      guard: () => null,
      device: null,
      json: (data: unknown, status = 200) => new Response(JSON.stringify(data), { status }),
      text: (body: string, status: number) => new Response(body, { status }),
    }) as never;
  const call = async (db: BoardDb, stateDir: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await handleBoardRoute(
      path.split("?")[0]!,
      new Request(`http://x${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }),
      ctx(db, stateDir),
    );
    return { status: res!.status, body: await res!.json().catch(() => null) };
  };

  test("refused to an agent pane; the branch is only signalled; the gesture takes a real backup", async () => {
    const { root, clones } = setup(2);
    const [a, b] = clones as [string, string];
    const clock = { t: 1_000_000 };
    const pa = install(a, A, clock);
    pa.db.createCard({ title: "c", repoPath: a });
    await pa.activate();

    const pb = install(b, B, clock);
    const stateDir = mkdtempSync(join(root, "state-"));
    const pane = await call(pb.db, stateDir, "POST", "/api/repos/share", { path: b, remote: "origin" }, { "x-herdwise-pane": "p1" });
    expect(pane.status).toBe(403);
    expect(pb.db.repoShare(b)).toBeNull();

    const seen = await call(pb.db, stateDir, "GET", `/api/repos/share?repo=${encodeURIComponent(b)}`);
    expect(seen.body).toMatchObject({ share: null, remotes: ["origin"], remote: "origin", branch: true, wasShared: false, identity: "p1@t", sync: null });
    expect(pb.db.repoShare(b)).toBeNull();

    const on = await call(pb.db, stateDir, "POST", "/api/repos/share", { path: b, remote: "origin" });
    expect(on.body).toMatchObject({ ok: true, existed: true });
    expect(JSON.parse(readFileSync(on.body.backup, "utf8")).kind).toBe("collie-board-backup");
    expect(pb.db.listCards().map((c) => c.title)).toEqual(["c"]);

    pb.db.createCard({ title: "unsent", repoPath: b });
    const unsent = pb.db.journalUnsent(b);
    const off = await call(pb.db, stateDir, "POST", "/api/repos/share", { path: b, remote: null });
    expect(off.body).toEqual({ ok: true, dropped: unsent });
    expect((await call(pb.db, stateDir, "GET", `/api/repos/share?repo=${encodeURIComponent(b)}`)).body).toMatchObject({ share: null, wasShared: true });
  });

  test("the backup taken first holds the tables only: no deliverable is read, and restoring it touches none", async () => {
    const { root, clones } = setup(1);
    const a = clones[0]!;
    const pa = install(a, A, { t: 1_000_000 });
    const card = pa.db.createCard({ title: "before", repoPath: a });
    const stateDir = mkdtempSync(join(root, "state-"));
    const dir = join(stateDir, "deliverables", card.id);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "shot.png");
    writeFileSync(file, "deliverable bytes");

    const read = spyOn(fsp, "readFile");
    const on = await call(pa.db, stateDir, "POST", "/api/repos/share", { path: a, remote: "origin" });
    const opened = read.mock.calls.map(([path]) => String(path));
    read.mockRestore();
    expect(on.body).toMatchObject({ ok: true });
    expect(opened).not.toContain(file);
    const parsed = parseBackup(JSON.parse(readFileSync(on.body.backup, "utf8")));
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.value.files).toEqual([]);

    pa.db.patchCard(card.id, { title: "after" });
    await restoreBackup(pa.db, stateDir, parsed.value);
    expect(pa.db.getCard(card.id)!.title).toBe("before");
    expect(pa.db.repoShare(a)).toBeNull();
    expect(readFileSync(file, "utf8")).toBe("deliverable bytes");
  });

  test("a backup that fails shares nothing, changes nothing and says so", async () => {
    const { root, bare, clones } = setup(1);
    const a = clones[0]!;
    const pa = install(a, A, { t: 1_000_000 });
    pa.db.createCard({ title: "c", repoPath: a });
    const before = pa.db.dump();
    const stateDir = join(root, "not-a-dir"); // a file where the state dir should be: mkdir fails
    writeFileSync(stateDir, "");

    const r = await call(pa.db, stateDir, "POST", "/api/repos/share", { path: a, remote: "origin" });
    expect(r).toMatchObject({ status: 409, body: { ok: false, kind: "backup" } });
    expect(r.body.error).toMatch(/^The backup failed, nothing was shared: .*ENOTDIR/);
    expect(pa.db.dump()).toEqual(before);
    expect(branchOf(bare)).toBe("");
    // Not left busy: the next gesture goes through.
    expect(await pa.activate()).toMatchObject({ ok: true });
  });

  test("a public remote is shared only with the explicit agreement", async () => {
    const { root, clones } = setup(1);
    const a = clones[0]!;
    const pa = install(a, A, { t: 1_000_000 });
    const stateDir = mkdtempSync(join(root, "state-"));
    const real = visibilityProbe.ask;
    visibilityProbe.ask = async () => "public";
    try {
      expect((await call(pa.db, stateDir, "GET", `/api/repos/share?repo=${encodeURIComponent(a)}`)).body).toMatchObject({ visibility: "public" });
      for (const acceptPublic of [undefined, "true", false]) {
        const no = await call(pa.db, stateDir, "POST", "/api/repos/share", { path: a, remote: "origin", acceptPublic });
        expect(no).toMatchObject({ status: 409, body: { ok: false, kind: "public" } });
        expect(no.body.error).toContain("public");
      }
      expect(pa.db.repoShare(a)).toBeNull();
      const yes = await call(pa.db, stateDir, "POST", "/api/repos/share", { path: a, remote: "origin", acceptPublic: true });
      expect(yes.body).toMatchObject({ ok: true });
    } finally {
      visibilityProbe.ask = real;
    }
  });

  test("« Renvoyer mon journal »: a force-push is signalled, holds the sends, and the resend restores it for every pair", async () => {
    const { root, bare, clones } = setup(2);
    const [a, b] = clones as [string, string];
    const clock = { t: 1_000_000 };
    const stateDir = mkdtempSync(join(root, "state-"));
    const pa = install(a, A, clock);
    const c1 = pa.db.createCard({ title: "first", repoPath: a });
    await pa.activate();
    const old = branchOf(bare);
    const c2 = pa.db.createCard({ title: "second", repoPath: a });
    clock.t += FETCH_EVERY_MS;
    await pa.tick();
    expect(branchOf(bare)).not.toBe(old);

    sh(bare, "update-ref", "refs/heads/herdwise-board", old); // someone force-pushes an older state
    clock.t += FETCH_EVERY_MS;
    await pa.tick();
    expect(journalStatus(pa.db, a)).toMatchObject({ rewritten: true });
    // Held: a write here does not build on the rewritten branch.
    pa.db.patchCard(c1.id, { title: "first, edited" });
    clock.t += FETCH_EVERY_MS;
    await pa.tick();
    expect(branchOf(bare)).toBe(old);

    const route = (headers: Record<string, string> = {}) => call(pa.db, stateDir, "POST", "/api/repos/share/resend", { path: a }, headers);
    expect((await route({ "x-herdwise-pane": "p1" })).status).toBe(403);
    expect(branchOf(bare)).toBe(old);
    const r = await route();
    expect(r).toMatchObject({ status: 200, body: { ok: true } });
    expect(journalStatus(pa.db, a)).toMatchObject({ rewritten: false, unsent: 0, error: null });
    const lines = sh(bare, "show", `herdwise-board:cards/${c1.id}/${A}.jsonl`);

    // Idempotent: a second resend adds no line.
    expect((await route()).body).toMatchObject({ ok: true });
    expect(sh(bare, "show", `herdwise-board:cards/${c1.id}/${A}.jsonl`)).toBe(lines);

    // Another pair, sharing afterwards, gets everything.
    const pb = install(b, B, clock);
    clock.t += 1;
    await pb.activate();
    expect(pb.db.getCard(c1.id)?.title).toBe("first, edited");
    expect(pb.db.getCard(c2.id)?.title).toBe("second");
  });
});
