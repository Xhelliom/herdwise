import { describe, expect, it } from "bun:test";

import { handleBoardRoute, PANE_HEADER } from "./board-routes.ts";
import { BoardDb } from "./db.ts";
import type { GitRunner } from "./git.ts";
import { changeRequests, ReviewRelay, reviewPrompt, submitReview } from "./pr-review.ts";
import type { EngineSnapshot } from "./state-engine.ts";

const URL_ = "https://github.com/o/r/pull/7";
const review = (over: Record<string, unknown> = {}) => ({ id: "R1", author: { login: "bob" }, authorAssociation: "COLLABORATOR", state: "CHANGES_REQUESTED", body: "Rename it\nplease", submittedAt: "2026-01-01T00:00:00Z", ...over });
const view = (...reviews: unknown[]) => JSON.stringify({ author: { login: "ana" }, reviews });
const snap = { bridge: "connected", agents: [] } as unknown as EngineSnapshot;

describe("changeRequests", () => {
  it("keeps a trusted other account's standing request", () => {
    expect(changeRequests(view(review()))).toEqual([{ id: "R1", by: "bob", body: "Rename it\nplease" }]);
  });
  it("drops the author's, a stranger's, and one the same reviewer lifted", () => {
    expect(changeRequests(view(review({ author: { login: "ana" } })))).toEqual([]);
    expect(changeRequests(view(review({ authorAssociation: "NONE" })))).toEqual([]);
    expect(changeRequests(view(review(), review({ id: "R2", state: "APPROVED", submittedAt: "2026-01-02T00:00:00Z" })))).toEqual([]);
    expect(changeRequests("nope")).toEqual([]);
  });
  it("quotes every line with its author", () => {
    const p = reviewPrompt({ id: "R1", by: "bob", body: "Rename it\nplease" }, URL_);
    expect(p).toContain("bob requested changes");
    expect(p).toContain("> Rename it\n> please");
  });
});

function board() {
  const db = new BoardDb(":memory:");
  db.setRepoListed("/repo", true);
  const card = db.createCard({ title: "c", repoPath: "/repo" });
  db.recordEvent(card.id, "card.pr_opened", { url: URL_ });
  return { db, card };
}

describe("ReviewRelay", () => {
  it("types a review once, even from a new relay after a restart", async () => {
    const { db } = board();
    const typed: string[] = [];
    const ports = { reviews: async () => view(review()), target: () => async (t: string) => void typed.push(t) };
    expect(await new ReviewRelay(db, ports).nowFor(URL_)).toBe("sent");
    expect(await new ReviewRelay(db, ports).nowFor(URL_)).toBe("nothing");
    expect(typed).toHaveLength(1);
  });
  it("keeps it for later when no agent can take it, or the send is refused", async () => {
    const { db } = board();
    const reviews = async () => view(review());
    expect(await new ReviewRelay(db, { reviews, target: () => null }).nowFor(URL_)).toBe("no-agent");
    const down = { reviews, target: () => async () => Promise.reject(new Error("gone")) };
    expect(await new ReviewRelay(db, down).nowFor(URL_)).toBe("no-agent");
    expect(await new ReviewRelay(db, { reviews, target: () => async () => {} }).nowFor(URL_)).toBe("sent");
  });
  it("does not ask GitHub when nobody can be typed to, then asks at most once a minute", async () => {
    const { db } = board();
    let asked = 0;
    let reachable = false;
    let now = 0;
    const relay = new ReviewRelay(db, { reviews: async () => (asked++, view()), target: () => (reachable ? async () => {} : null) }, () => now);
    relay.update(snap);
    expect(asked).toBe(0);
    reachable = true;
    relay.update(snap);
    await Bun.sleep(0);
    now = 30_000;
    relay.update(snap);
    expect(asked).toBe(1);
  });
});

describe("submitReview", () => {
  const gh = (me: string, calls: string[][] = []): GitRunner => async (args) => {
    calls.push(args);
    if (args[0] === "api") return { ok: true, stdout: `${me}\n`, stderr: "" };
    if (args[1] === "view") return { ok: true, stdout: JSON.stringify({ author: { login: "ana" }, url: URL_ }), stderr: "" };
    return { ok: true, stdout: "", stderr: "" };
  };
  it("approves, and requests changes then delivers them", async () => {
    const { db } = board();
    const calls: string[][] = [];
    expect(await submitReview(db, "/repo", "7", { action: "approve" }, gh("bob", calls))).toEqual({ ok: true, delivery: "nothing" });
    expect(calls).toContainEqual(["pr", "review", "7", "--approve"]);
    const r = await submitReview(db, "/repo", "7", { action: "request_changes", text: "-x" }, gh("bob", calls), async () => "sent");
    expect(r).toEqual({ ok: true, delivery: "sent" });
    expect(calls).toContainEqual(["pr", "review", "7", "--request-changes", "--body", "-x"]);
  });
  it("refuses the operator's own PR, an empty request and an unknown repo, posting nothing", async () => {
    const { db } = board();
    const calls: string[][] = [];
    expect(await submitReview(db, "/repo", "7", { action: "approve" }, gh("ana", calls))).toMatchObject({ ok: false, status: 409 });
    expect(await submitReview(db, "/repo", "7", { action: "request_changes", text: " " }, gh("bob", calls))).toMatchObject({ status: 400 });
    expect(await submitReview(db, "/x", "7", { action: "approve" }, gh("bob", calls))).toMatchObject({ status: 403 });
    expect(calls.some((c) => c[1] === "review")).toBe(false);
  });
  it("is refused to any pane at the route", async () => {
    const { db } = board();
    const req = new Request("http://x/api/board/prs/7/review", { method: "POST", headers: { [PANE_HEADER]: "w1:p1" }, body: JSON.stringify({ repo: "/repo", action: "approve" }) });
    const ctx = { db, text: (b: string, status: number) => new Response(b, { status }) } as never;
    expect((await handleBoardRoute("/api/board/prs/7/review", req, ctx))?.status).toBe(403);
  });
});
