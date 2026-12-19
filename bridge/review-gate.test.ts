import { describe, expect, it } from "bun:test";

import { lotsRefusal } from "./autonomy.ts";
import { handleBoardRoute, PANE_HEADER, type BoardContext } from "./board-routes.ts";
import { runningCards } from "./cards.ts";
import { BoardDb, type Card } from "./db.ts";
import type { GitRunner } from "./git.ts";
import { deriveHealth } from "./health.ts";
import { landPr, MAX_UNREADABLE, MAX_WAIT_MS, mergeCard, mergeWhenReady } from "./integrate.ts";
import { lotView } from "./lot.ts";
import { awaitsReview, reviewVerdict } from "./review-gate.ts";
import { runState } from "./run.ts";

const review = (login: string, state: string, commit = "head", at = "2026-12-19T10:00:00Z", authorAssociation = "COLLABORATOR") => ({ author: { login }, state, authorAssociation, submittedAt: at, commit: { oid: commit } });
const view = (reviews: object[], over: object = {}) => JSON.stringify({ author: { login: "me" }, headRefOid: "head", reviewDecision: "", reviews, ...over });

describe("reviewVerdict — what counts as an agreement", () => {
  const ok = (reviews: object[], over?: object) => reviewVerdict(view(reviews, over))!.approved;
  it("another account's approval of the PR's last commit, with reviewDecision empty", () => {
    expect(reviewVerdict(view([review("lea", "APPROVED")]))).toEqual({ approved: true, head: "head", by: "lea" });
  });
  it("not none, not the author's own, not a comment", () => {
    expect(ok([])).toBe(false);
    expect(ok([review("me", "APPROVED")])).toBe(false);
    expect(ok([review("lea", "COMMENTED")])).toBe(false);
    expect(ok([review("lea", "DISMISSED")])).toBe(false);
  });
  it("not a passer-by's or an app's: on a public repo anyone can approve", () => {
    expect(ok([review("stranger", "APPROVED", "head", undefined, "NONE")])).toBe(false);
    expect(ok([review("past-contributor", "APPROVED", "head", undefined, "CONTRIBUTOR")])).toBe(false);
    // …and a stranger's objection holds nothing either.
    expect(ok([review("lea", "APPROVED"), review("stranger", "CHANGES_REQUESTED", "head", "2026-12-19T11:00:00Z", "NONE")])).toBe(true);
  });
  it("not one given before a new commit", () => {
    expect(reviewVerdict(view([review("lea", "APPROVED", "old")]))).toMatchObject({ approved: false, why: expect.stringContaining("lea") });
  });
  it("a later change request holds it, a later approval lifts it, a later comment changes nothing", () => {
    const later = "2026-12-19T11:00:00Z";
    expect(ok([review("lea", "APPROVED"), review("tom", "CHANGES_REQUESTED", "head", later)])).toBe(false);
    expect(ok([review("lea", "CHANGES_REQUESTED"), review("lea", "APPROVED", "head", later)])).toBe(true);
    expect(ok([review("lea", "APPROVED"), review("lea", "COMMENTED", "head", later)])).toBe(true);
  });
  it("GitHub's own rule still unmet (two approvals asked) is not an agreement", () => {
    expect(ok([review("lea", "APPROVED")], { reviewDecision: "REVIEW_REQUIRED" })).toBe(false);
  });
  it("is null when unreadable, never a guess", () => {
    expect(reviewVerdict("nope")).toBeNull();
    expect(reviewVerdict("{}")).toBeNull();
  });
});

const gate = { runId: "r1", ok: true, why: "gate green" };
function world(mode: "auto" | "review" = "review") {
  const t = { now: Date.parse("2026-12-19T10:00:00Z"), reviews: [] as object[], checks: "SUCCESS", mergeable: "MERGEABLE", merge: "", offline: false };
  const db = new BoardDb(":memory:", () => t.now);
  db.setRepoMergeMode("/repo", mode);
  const card = db.createCard({ title: "t", repoPath: "/repo", baseRef: "main", branch: "board/x" });
  db.recordEvent(card.id, "card.pr_opened", { url: "u" });
  const calls: string[][] = [];
  const gh: GitRunner = async (args) => {
    calls.push(args);
    const out = (v: string) => ({ ok: true, stdout: v, stderr: "" });
    if (t.offline) return { ok: false, stdout: "", stderr: "offline" };
    if (args[1] === "merge") return args.includes("--auto") || t.merge ? { ok: false, stdout: "", stderr: t.merge || "no auto" } : out("");
    const fields = args[args.indexOf("--json") + 1]!;
    if (fields.includes("reviews")) return out(view(t.reviews));
    if (fields === "statusCheckRollup") return out(JSON.stringify({ statusCheckRollup: [{ name: "ci", status: "COMPLETED", conclusion: t.checks, detailsUrl: "" }] }));
    if (fields.includes("mergeable")) return out(JSON.stringify({ state: "OPEN", url: "u", mergeable: t.mergeable, createdAt: "2026-12-01T00:00:00Z", baseRefName: "main" }));
    return out("log");
  };
  const merges = () => calls.filter((a) => a[1] === "merge");
  const said = () => db.listEvents(card.id).filter((e) => e.type === "run.merge").map((e) => e.payload as Record<string, unknown>);
  const ask = () => mergeWhenReady(db, card.id, "/repo", "board/x", gate, gh, () => t.now);
  return { t, db, card, gh, merges, said, ask };
}

describe("mergeWhenReady on a repo set to « after review »", () => {
  it("automatic stays the default, arms GitHub and merges without reading a review", async () => {
    const w = world("auto");
    expect(new BoardDb(":memory:").repoMergeMode("/repo")).toBe("auto");
    await landPr(w.db, w.card.id, "/repo", "board/x", gate, w.gh);
    expect(w.merges()).toEqual([["pr", "merge", "board/x", "--auto", "--squash"], ["pr", "merge", "board/x", "--squash"]]);
  });

  it("never arms GitHub's auto-merge, waits — for days, said once — then merges the approved commit alone", async () => {
    const w = world();
    await landPr(w.db, w.card.id, "/repo", "board/x", gate, w.gh);
    w.t.now += MAX_WAIT_MS * 30;
    await w.ask();
    expect(w.merges()).toEqual([]);
    expect(w.said()).toEqual([{ runId: "r1", merged: false, wait: true, review: true, reason: expect.stringContaining("review") }]);
    w.t.reviews = [review("lea", "APPROVED")];
    await w.ask();
    expect(w.merges()).toEqual([["pr", "merge", "board/x", "--match-head-commit", "head", "--squash"]]);
    expect(w.said()[0]).toMatchObject({ merged: true, reason: expect.stringContaining("lea") });
  });

  it("GitHub unreadable for a weekend does not stop the wait", async () => {
    const w = world();
    await w.ask();
    w.t.offline = true;
    for (let i = 0; i < MAX_UNREADABLE * 3; i++) await w.ask();
    expect(w.said()).toHaveLength(1);
  });

  it("a red check still goes to the worker while the review is awaited", async () => {
    const w = world();
    w.t.checks = "FAILURE";
    await w.ask();
    expect(w.said()[0]).toMatchObject({ ci: { name: "ci" } });
  });

  it("once approved, a transient wait is an ordinary one again, with its ceiling", async () => {
    const w = world();
    await w.ask();
    w.t.reviews = [review("lea", "APPROVED")];
    w.t.mergeable = "UNKNOWN";
    await w.ask();
    expect(w.said()[0]!.review).toBeUndefined();
    w.t.now += MAX_WAIT_MS + 1;
    await w.ask();
    expect(w.said()[0]!.wait).toBeUndefined();
  });

  it("a commit pushed between the reading and the merge: back to waiting, not a halt", async () => {
    const w = world();
    w.t.reviews = [review("lea", "APPROVED")];
    w.t.merge = "GraphQL: Head branch was modified. Review and try the merge again. (mergePullRequest)";
    await w.ask();
    expect(w.said()[0]).toMatchObject({ wait: true, review: true });
  });

  it("a person alone still merges by hand", async () => {
    const w = world();
    expect(await mergeCard(w.db, w.db.getCard(w.card.id)!, w.gh)).toMatchObject({ ok: true });
    expect(w.merges()).toHaveLength(1);
  });
});

describe("a lot that awaits a review", () => {
  function lot(opts: { maxParallel?: number; second?: "chained" | "free" } = {}) {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "review" });
    const b = opts.second ? db.createCard({ title: "b", repoPath: "/r", status: "ready", dependsOn: opts.second === "chained" ? a.id : undefined }) : null;
    const run = db.createRun({ repoPath: "/r", cardIds: [a.id, ...(b ? [b.id] : [])], foldInCap: 0, ...(opts.maxParallel ? { maxParallel: opts.maxParallel } : {}) });
    db.openSession({ cardId: a.id, paneId: "p1" });
    db.recordRunEvent(a.id, "run.merge", { runId: run.id, merged: false, reason: "waiting for a review", wait: true, review: true });
    const journals = () => db.runMembers(run.id).map((card: Card) => ({ card, events: db.listEvents(card.id, 200) }));
    return { db, a, run, state: () => runState(run, journals()), journals };
  }

  it("has its own state: not halted, not blocked, no lot slot nor agent slot held", () => {
    const w = lot();
    expect(w.state()).toBe("review");
    expect(lotView(w.db, w.run)).toMatchObject({ awaitingReview: true, halted: null, blocked: 0 });
    const next = w.db.createRun({ repoPath: "/r", cardIds: [w.db.createCard({ title: "n", repoPath: "/r" }).id], foldInCap: 0, planned: true });
    expect(lotsRefusal(w.db, next)).toBeNull();
    expect(runningCards(w.db)).toBe(0);
  });

  it("survives its agent's pane: a reboot during the wait changes nothing", () => {
    const w = lot();
    w.db.setStatus(w.a.id, "orphaned", "pane gone");
    expect(w.state()).toBe("review");
    expect(lotView(w.db, w.run).blocked).toBe(0);
  });

  it("is not a stall nor a stuck card in /api/health", () => {
    const w = lot();
    const now = Date.now() + 3 * 86_400_000;
    const h = deriveHealth({ now, lots: [{ run: w.run, members: w.journals(), orchestrator: true }], cards: w.journals(), gateEvents: [], routes: [], bridge: { uptimeMs: 1, lastDisconnectAt: null } });
    expect(h.stalls).toEqual([]);
    expect(h.lots[0]).toMatchObject({ cards: [], awaitingReview: true });
  });

  it("still runs while another card can work", () => {
    expect(lot({ second: "chained" }).state()).toBe("review");
    expect(lot({ second: "free", maxParallel: 1 }).state()).toBe("review");
    expect(lot({ second: "free" }).state()).toBe("running");
  });

  it("ends with the wait: merged, sent back or halted", () => {
    for (const [type, payload] of [["run.merge", { merged: true, reason: "ok" }], ["run.halted", { reason: "x" }]] as const) {
      const w = lot();
      w.db.recordRunEvent(w.a.id, type, { runId: w.run.id, ...payload } as never);
      expect(awaitsReview(w.db.listEvents(w.a.id))).toBe(false);
    }
  });
});

describe("the setting's route", () => {
  const ctx = (db: BoardDb) => ({ db, guard: () => null, audit: { record: () => {} }, json: (v: unknown, status = 200) => Response.json(v, { status }), text: (v: string, status = 200) => new Response(v, { status }) }) as unknown as BoardContext;
  const post = (db: BoardDb, path: string, body: object, pane?: string) =>
    handleBoardRoute(path, new Request(`http://x${path}`, { method: "POST", headers: { "content-type": "application/json", ...(pane ? { [PANE_HEADER]: pane } : {}) }, body: JSON.stringify(body) }), ctx(db));

  it("is the operator's, keeps the other fields, and refuses another word", async () => {
    const db = new BoardDb(":memory:");
    db.setRepoWorkBranch("/r", "develop");
    expect((await post(db, "/api/repos/merge-policy", { path: "/r", mergeMode: "review" }, "w1:p1"))!.status).toBe(403);
    expect(db.repoMergeMode("/r")).toBe("auto");
    expect(await (await post(db, "/api/repos/merge-policy", { path: "/r", mergeMode: "review" }))!.json()).toMatchObject({ mergeMode: "review", workBranch: "develop" });
    db.setRepoWorkBranch("/r", null); // prunes an empty row, not this one
    expect(db.repoMergeMode("/r")).toBe("review");
    expect((await post(db, "/api/repos/merge-policy", { path: "/r", mergeMode: "maybe" }))!.status).toBe(400);
  });

  it("is saved even when GitHub will not disarm, and names the PR still armed", async () => {
    const db = new BoardDb(":memory:");
    const card = db.createCard({ title: "t", repoPath: "/nonexistent-repo" });
    db.recordEvent(card.id, "card.pr_opened", { url: "https://gh/pull/1" });
    db.recordEvent(card.id, "card.automerge_armed", { branch: "board/x" });
    const stillArmed = [{ title: "t", url: "https://gh/pull/1" }];
    expect(await (await post(db, "/api/repos/merge-policy", { path: "/nonexistent-repo", mergeMode: "review" }))!.json()).toMatchObject({ mergeMode: "review", stillArmed });
    const read = await handleBoardRoute("/api/repos/merge-policy", new Request("http://x/api/repos/merge-policy?repo=/nonexistent-repo"), ctx(db));
    expect(await read!.json()).toMatchObject({ stillArmed });
  });

  it("an agent's pane may not tap Merge on a card of such a repo", async () => {
    const db = new BoardDb(":memory:");
    db.setRepoMergeMode("/r", "review");
    const card = db.createCard({ title: "t", repoPath: "/r", branch: "board/x" });
    expect((await post(db, `/api/cards/${card.id}/integration`, { action: "merge" }, "w1:p1"))!.status).toBe(403);
  });
});
