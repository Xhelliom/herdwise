import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitFreeEnv } from "../scripts/test-env.ts";

import { BoardDb, PROJECT_COMMENT_EVENT, projectThreadKey, type JournalEntry } from "./db.ts";
import { receiveJournal, runGit, sendJournal } from "./git.ts";
import { formatHlc, Hlc, MAX_AHEAD_MS, parseHlc, PEER_EVENT_TYPES } from "./journal.ts";
import { FETCH_EVERY_MS, JournalSync, journalStatus } from "./journal-sync.ts";
import type { EngineSnapshot } from "./state-engine.ts";

// ADR 0091: what a line received from the shared journal must be to be applied — its date, its signer, its type.

const REPO = "/r/shared";
const A = "aaaaaaaaaaaa";
const B = "bbbbbbbbbbbb";
const C = "cccccccccccc";
const SNAP: EngineSnapshot = { agents: [], shellPanes: [], workspaces: [], tabs: [], bridge: "connected" };
const DAY = MAX_AHEAD_MS;

const at = (ms: number, pairId = B, counter = 0) => formatHlc({ ms, counter, pairId });
const line = (entity: string, hlc: string, type: string, fields: Record<string, unknown>): JournalEntry => ({ entity, event: { v: 1, hlc, type, by: "b@x", fields } });
const set = (id: string, hlc: string, fields: Record<string, unknown>) => line(`cards/${id}`, hlc, "card.set", fields);
const said = (id: string, hlc: string, type: string, payload: unknown = { text: "hi" }, ts = 5) => line(`cards/${id}`, hlc, "card.event", { type, payload, ts });

function board(share = REPO): BoardDb {
  let t = 1_000;
  const db = new BoardDb(":memory:", () => t++);
  db.setRepoShare(share, "origin");
  return db;
}

describe("the clock", () => {
  test("a date more than 24 h ahead is not taken in; one within is", () => {
    const c = new Hlc(A, () => 1_000);
    c.observe(at(1_000 + DAY + 1));
    expect(parseHlc(c.next())!.ms).toBe(1_000);
    c.observe(at(1_000 + DAY));
    expect(c.next() > at(1_000 + DAY)).toBe(true);
  });

  test("a clock found too far ahead goes back to the wall clock", () => {
    let wall = 10 * DAY;
    const c = new Hlc(A, () => wall);
    c.next();
    wall = 1_000;
    expect(parseHlc(c.next())).toEqual({ ms: 1_000, counter: 0, pairId: A });
  });
});

describe("the date", () => {
  test("set aside, counted, no trace on the clock, the rest applied; applied once its date is near — same board as one that read it then", () => {
    const clock = { t: 1_000_000 };
    const late = set("c1", at(clock.t + 3 * DAY), { title: "ahead" });
    const lines = [set("c1", at(1), { title: "one", spec: "s" }), late, said("c1", at(clock.t + 3 * DAY, B, 1), "card.comment"), set("c2", at(2), { title: "two" })];
    const early = board();
    const hlc = new Hlc(A, () => clock.t);
    early.applyJournal(REPO, lines, hlc);
    expect(early.listCards().map((c) => c.title).sort()).toEqual(["one", "two"]);
    expect(early.journalSkipped(REPO)).toBe(2);
    expect(early.journalAhead(REPO, hlc)).toBe(false);
    expect(parseHlc(hlc.next())!.ms).toBe(clock.t);

    clock.t += 2 * DAY + 1;
    early.applyJournal(REPO, [], hlc);
    const tardy = board();
    tardy.applyJournal(REPO, lines, new Hlc(C, () => clock.t));
    for (const db of [early, tardy]) {
      expect(db.getCard("c1")).toMatchObject({ title: "ahead", spec: "s" });
      expect(db.listEventsOf("c1", ["card.comment"])).toHaveLength(1);
      expect(db.journalSkipped(REPO)).toBe(0);
    }
  });

  test("a line only withdraws one of its own pair", () => {
    const db = board();
    const clock = new Hlc(A, () => 1_000);
    const theirs = at(5_000, C);
    db.applyJournal(REPO, [set("c1", at(1), { title: "x", redated: theirs })], clock);
    db.applyJournal(REPO, [set("c1", theirs, { title: "kept" })], clock);
    expect(db.getCard("c1")!.title).toBe("kept");
  });

  test("a wall clock that went back rewrites nothing", () => {
    const db = new BoardDb(":memory:", () => 100 * DAY);
    db.setRepoShare(REPO, "origin");
    db.createCard({ title: "x", repoPath: REPO });
    db.journalOutbox(REPO, new Hlc(A, () => 100 * DAY), "a@x");
    const back = new Hlc(A, () => 1_000);
    expect(db.journalAhead(REPO, back)).toBe(false);
    db.rebuildJournal(REPO, [set("c9", at(100 * DAY, A), { title: "mine" })], back);
    expect(db.journalOutbox(REPO, back, "a@x").some((e) => "redated" in e.event.fields)).toBe(false);
  });
});

describe("the type", () => {
  test("an unknown one is set aside without stopping the rest, and applied by a version that knows it", () => {
    const db = board();
    const clock = new Hlc(A, () => 1_000);
    const lines = [set("c1", at(1), { title: "x" }), said("c1", at(2), "card.from_tomorrow"), said("c1", at(3), "session.opened"), said("c1", at(4), "card.comment")];
    db.applyJournal(REPO, lines, clock);
    db.applyJournal(REPO, lines, clock); // read twice, counted once
    const types = () => db.listEvents("c1").map((e) => e.type).sort();
    expect(types()).toEqual(["card.comment"]);
    expect(db.journalSkipped(REPO)).toBe(2);

    const known = PEER_EVENT_TYPES as Set<string>;
    known.add("card.from_tomorrow");
    try {
      db.applyJournal(REPO, [], clock);
      expect(types()).toEqual(["card.comment", "card.from_tomorrow"]);
      expect(db.journalSkipped(REPO)).toBe(1);
    } finally {
      known.delete("card.from_tomorrow");
    }
  });

  test("the list holds every type the bridge records on a card and shares", () => {
    const consts = new Map<string, string>();
    const args: string[] = [];
    for (const f of readdirSync(import.meta.dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
      const src = readFileSync(join(import.meta.dir, f), "utf8");
      const own = new Map([...src.matchAll(/const ([A-Z_]+) = "([a-z]+\.[a-z_]+)"/g)].map((m) => [m[1]!, m[2]!]));
      for (const [k, v] of own) consts.set(k, v);
      for (const m of src.matchAll(/record(?:Run)?Event\((?!null)[^,()]+(?:\([^()]*\))?, ([^{]+?), /g)) args.push(m[1]!.replace(/\b[A-Z_]{4,}\b/g, (k) => (own.has(k) ? `"${own.get(k)}"` : k)));
    }
    const types = new Set(args.flatMap((a) => [...a.replace(/\b[A-Z_]{4,}\b/g, (k) => `"${consts.get(k) ?? ""}"`).matchAll(/"([a-z]+\.[a-z_]+)"/g)].map((m) => m[1]!)));
    expect(types.size).toBeGreaterThan(60); // the scan still reads the code
    const db = board();
    const card = db.createCard({ title: "c", repoPath: REPO });
    for (const t of types) if (!t.startsWith("project.") && !t.startsWith("voice.")) db.recordEvent(card.id, t, {});
    const sent = new Set(db.journalOutbox(REPO, new Hlc(A), "a@x").filter((e) => e.event.type === "card.event").map((e) => String(e.event.fields.type)));
    expect([...sent].filter((t) => !PEER_EVENT_TYPES.has(t))).toEqual([]);
  });
});

test("a healthy journal gives the same board, line for line, with nothing set aside", () => {
  const src = board();
  const phase = src.createPhase({ repoPath: REPO, name: "P", goal: "g" });
  const one = src.createCard({ title: "one", repoPath: REPO, acceptance: ["a"], phaseId: phase.id });
  const gone = src.createCard({ title: "gone", repoPath: REPO });
  for (const type of PEER_EVENT_TYPES) src.recordEvent(one.id, type, { from: type });
  src.recordEvent(projectThreadKey(REPO), PROJECT_COMMENT_EVENT, { text: "all" });
  src.createReview({ cardId: one.id, verdict: "ok", notes: "n", todos: [] });
  src.createRun({ repoPath: REPO, cardIds: [one.id], foldInCap: 1, planned: true, name: "lot" });
  src.putRoadmap(REPO, { vision: "v", items: [] }, 0);
  src.deleteCard(gone.id);
  const lines = src.journalOutbox(REPO, new Hlc(A), "a@x");
  const state = (db: BoardDb) => {
    const d = db.dump() as Record<string, Record<string, unknown>[]>;
    // An empty JSON column travels as "null".
    const rows = (t: string, drop: string[]) => d[t]!.map((r) => JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => !drop.includes(k)).map(([k, v]) => [k, v === "null" ? null : v])))).sort();
    const live = d.event!.filter((e) => e.card_id !== gone.id && e.card_id !== null).map((e) => JSON.stringify([e.card_id, e.type, e.payload, e.ts])).sort();
    return { card: rows("card", ["updated_at"]), run: rows("run", []), phase: rows("phase", ["updated_at"]), review: rows("review", ["session_id"]), roadmap: rows("roadmap", ["updated_at", "revision"]), live };
  };
  for (const order of [lines, lines.toReversed()]) {
    const dst = board();
    dst.rebuildJournal(REPO, order, new Hlc(B));
    expect(state(dst)).toEqual(state(src));
    expect(dst.journalSkipped(REPO)).toBe(0);
    expect(dst.journalUnsent(REPO)).toBe(0);
  }
});

test("rows stamped by another pair (a backup restored here) leave under this one's signature", () => {
  const src = board();
  src.createCard({ title: "x", repoPath: REPO });
  src.journalOutbox(REPO, new Hlc(A), "a@x");
  const dst = board();
  dst.restore(src.dump());
  const out = dst.journalOutbox(REPO, new Hlc(B), "b@x");
  expect(out.length).toBeGreaterThan(0);
  expect(new Set(out.map((e) => parseHlc(e.event.hlc)!.pairId))).toEqual(new Set([B]));
});

// ── over git ──

function sh(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { cwd, env: gitFreeEnv });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString();
}

function clones(n: number): string[] {
  const root = mkdtempSync(join(tmpdir(), "journal-guard-"));
  sh(root, "init", "-q", "--bare", "-b", "main", "remote.git");
  return Array.from({ length: n }, (_, i) => {
    const dir = join(root, `clone${i}`);
    sh(root, "clone", "-q", join(root, "remote.git"), dir);
    for (const [k, v] of [["user.email", `p${i}@t`], ["user.name", `p${i}`], ["commit.gpgsign", "false"]]) sh(dir, "config", k!, v!);
    return dir;
  });
}

function machine(repo: string, pair: string, clock: { t: number }) {
  const db = board(repo);
  const m = { db, repo, sync: new JournalSync(db, new Hlc(pair, () => clock.t), undefined, () => clock.t), tick: () => ((clock.t += FETCH_EVERY_MS), m.sync.update(SNAP)) };
  return m;
}

test("a line signed by another pair than its file's is not applied, stays in git, is counted; the file's own lines are", async () => {
  const [a, b] = clones(2) as [string, string];
  const clock = { t: 1_000_000 };
  const good = set("c1", at(1), { title: "good" });
  const bad = set("c1", at(2, C), { title: "bad" });
  await sendJournal(b, "origin", B, [good, bad]);
  expect(await receiveJournal(a, "origin")).toEqual({ ok: true, entries: [good], misfiled: [bad] });
  const pa = machine(a, A, clock);
  await pa.tick();
  await pa.tick();
  expect(pa.db.getCard("c1")!.title).toBe("good");
  expect(journalStatus(pa.db, a)).toMatchObject({ skipped: 1, error: null });
  expect(sh(a, "show", `refs/collie-board/journal:cards/c1/${B}.jsonl`)).toContain('"bad"');
  // Read, so not returned again — but still there for a whole read.
  expect(await receiveJournal(a, "origin")).toEqual({ ok: true, entries: [] });
  expect(await receiveJournal(a, "origin", runGit, true)).toEqual({ ok: true, entries: [good], misfiled: [bad] });
}, 30_000);

test("a board whose clock was pushed ahead before: back to normal, every write kept, once, on every board", async () => {
  const [a, b] = clones(2) as [string, string];
  const clock = { t: 1_000_000 };
  const FAR = 400 * DAY;
  // Before: A took a line from far ahead, so what it wrote since is dated after it — some sent, some waiting.
  const pa = machine(a, A, clock);
  const card = pa.db.createCard({ title: "first", repoPath: a });
  await pa.tick();
  const pushed = new Hlc(A, () => FAR);
  pa.db.patchCard(card.id, { title: "older", spec: "my spec" });
  pa.db.patchCard(card.id, { title: "sent" });
  pa.db.recordEvent(card.id, "card.comment", { text: "mine" });
  await sendJournal(a, "origin", A, pa.db.journalOutbox(a, pushed, "p0@t"));
  pa.db.dropJournalOutbox(a, 1e9);
  pa.db.patchCard(card.id, { capability: "waiting" });
  pa.db.journalOutbox(a, pushed, "p0@t");
  // The restart on this version, and an edit before its first fetch.
  pa.db.patchCard(card.id, { title: "last" });
  await pa.tick();
  expect(journalStatus(pa.db, a)).toMatchObject({ skipped: 0, unsent: 0, error: null });
  pa.db.patchCard(card.id, { tag: "bug" });
  expect(parseHlc(pa.db.journalOutbox(a, new Hlc(A, () => clock.t), "p0@t").at(-1)!.event.hlc)!.ms).toBeLessThan(clock.t + 1_000);
  await pa.tick();
  const commits = () => sh(a, "rev-list", "--count", "refs/collie-board/journal").trim();
  const before = commits();
  await pa.tick(); // repaired once, not on every fetch
  expect(commits()).toBe(before);

  const pb = machine(b, B, clock);
  const check = () => {
    for (const p of [pa, pb]) {
      expect(p.db.getCard(card.id)).toMatchObject({ title: "last", spec: "my spec", capability: "waiting", tag: "bug" });
      expect(p.db.listEventsOf(card.id, ["card.comment"]).map((e) => e.payload)).toEqual([{ text: "mine" }]);
      expect(p.db.journalSkipped(p.repo)).toBe(0);
    }
  };
  await pb.tick();
  check();
  // The day the old lines are dated comes: they were replaced, nothing goes back.
  clock.t = FAR;
  await pa.tick();
  await pb.tick();
  check();
}, 30_000);

test("a colleague's comment already here is not doubled when they send it again with a normal date", () => {
  const db = board();
  const clock = new Hlc(A, () => 1_000);
  const far = at(400 * DAY);
  const card = set("c1", at(1), { title: "x" });
  // Before this version: applied, and recorded under its far date.
  const old = new Hlc(A, () => 400 * DAY);
  db.applyJournal(REPO, [card, said("c1", far, "card.comment")], old);
  expect(db.journalAhead(REPO, clock)).toBe(true);
  db.rebuildJournal(REPO, [card, said("c1", far, "card.comment")], clock);
  expect(db.journalAhead(REPO, clock)).toBe(false);
  const again = said("c1", at(500), "card.comment");
  again.event.fields.redated = far;
  db.applyJournal(REPO, [again], clock);
  expect(db.listEventsOf("c1", ["card.comment"])).toHaveLength(1);
  expect(db.journalSkipped(REPO)).toBe(0);
});
