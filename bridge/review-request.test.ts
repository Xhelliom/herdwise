import { describe, expect, it } from "bun:test";

import { handleBoardRoute, PANE_HEADER } from "./board-routes.ts";
import { BoardDb } from "./db.ts";
import type { GitRunner } from "./git.ts";
import { parsePeople } from "./people.ts";
import { pendingFor, pendingRequest, requestReview, ReviewRequestSweep } from "./review-request.ts";

const URL_ = "https://github.com/o/r/pull/7";
const ME = "ana@x.io";
const BOB = "bob@x.io";

function board(pr = true) {
  const db = new BoardDb(":memory:");
  db.setRepoListed("/repo", true);
  db.setPeerIdentity("/repo", ME);
  const card = db.createCard({ title: "c", repoPath: "/repo" });
  if (pr) db.recordEvent(card.id, "card.pr_opened", { url: URL_ });
  return { db, card };
}
const roster = async () => parsePeople(`[[people]]\nemail="${BOB}"\nname="Bob"\ngithub="bobgh"`);
function fakeGh(view = "{}") {
  const calls: string[][] = [];
  const gh: GitRunner = async (args) => (calls.push(args), { ok: true, stdout: view, stderr: "" });
  return { gh, calls };
}
const pending = (db: BoardDb, id: string) => pendingRequest(db.listEvents(id, 100));

describe("people.toml github", () => {
  it("keeps a login, drops what could read as a flag", () => {
    expect(parsePeople('[[people]]\nemail="a@b"\ngithub="bob-1"')[0]!.github).toBe("bob-1");
    expect(parsePeople('[[people]]\nemail="a@b"\ngithub="--x"')[0]!.github).toBeUndefined();
  });
});

describe("requestReview", () => {
  it("journals the request and names the reviewer on GitHub", async () => {
    const { db, card } = board();
    const { gh, calls } = fakeGh();
    expect(await requestReview(db, "/repo", [card.id], BOB, gh, roster)).toEqual({ ok: true, github: "asked" });
    expect(calls).toEqual([["pr", "edit", URL_, "--add-reviewer", "bobgh"]]);
    expect(pending(db, card.id)).toMatchObject({ url: URL_, to: BOB, by: ME });
    expect(pendingFor(pending(db, card.id), BOB)).toBe(true);
    expect(pendingFor(pending(db, card.id), "eve@x.io")).toBe(false);
    expect(pendingFor(pending(db, card.id), ME)).toBe(false);
  });
  it("stays in the board without a GitHub login, and « any other member » names nobody", async () => {
    const { db, card } = board();
    const { gh, calls } = fakeGh();
    expect(await requestReview(db, "/repo", [card.id], "eve@x.io", gh, roster)).toEqual({ ok: true, github: "none" });
    expect(await requestReview(db, "/repo", [card.id], null, gh, roster)).toEqual({ ok: true, github: "none" });
    expect(calls).toEqual([]);
    expect(pendingFor(pending(db, card.id), "eve@x.io")).toBe(true);
  });
  it("waits for the PR, then names them once", async () => {
    const { db, card } = board(false);
    const { gh, calls } = fakeGh('{"author":{"login":"anagh"},"reviews":[],"state":"OPEN"}');
    expect(await requestReview(db, "/repo", [card.id], BOB, gh, roster)).toEqual({ ok: true, github: "later" });
    expect(pending(db, card.id)).toBeNull();
    db.recordEvent(card.id, "card.pr_opened", { url: URL_ });
    let now = 0;
    const sweep = new ReviewRequestSweep(db, gh, roster, () => now);
    await sweep.run();
    now += 61_000;
    await sweep.run();
    expect(calls.filter((c) => c[1] === "edit")).toEqual([["pr", "edit", URL_, "--add-reviewer", "bobgh"]]);
  });
  it("refuses a card of another repo", async () => {
    const { db } = board();
    expect(await requestReview(db, "/repo", ["nope"], null, fakeGh().gh, roster)).toMatchObject({ ok: false, status: 404 });
  });
});

describe("ReviewRequestSweep", () => {
  const review = (over: object = {}) =>
    JSON.stringify({ state: "OPEN", author: { login: "anagh" }, reviews: [{ author: { login: "bobgh" }, authorAssociation: "COLLABORATOR", state: "APPROVED", submittedAt: "2999-01-01T00:00:00Z", ...over }] });

  it("closes the request once the PR was reviewed on GitHub", async () => {
    const { db, card } = board();
    await requestReview(db, "/repo", [card.id], null, fakeGh().gh, roster);
    await new ReviewRequestSweep(db, fakeGh(review()).gh, roster).run();
    expect(pending(db, card.id)).toBeNull();
  });
  it("ignores a comment, the author's, and an older review", async () => {
    for (const over of [{ state: "COMMENTED" }, { author: { login: "anagh" } }, { submittedAt: "2000-01-01T00:00:00Z" }]) {
      const { db, card } = board();
      await requestReview(db, "/repo", [card.id], null, fakeGh().gh, roster);
      await new ReviewRequestSweep(db, fakeGh(review(over)).gh, roster).run();
      expect(pending(db, card.id)).not.toBeNull();
    }
  });
  it("a merged PR ends it without asking", async () => {
    const { db, card } = board();
    await requestReview(db, "/repo", [card.id], null, fakeGh().gh, roster);
    db.recordEvent(card.id, "card.pr_merged", {});
    expect(pending(db, card.id)).toBeNull();
  });
});

describe("the route", () => {
  it("is refused to a pane", async () => {
    const { db } = board();
    const req = new Request("http://x/api/board/review-request", { method: "POST", headers: { [PANE_HEADER]: "p1" }, body: "{}" });
    const ctx = { db, guard: () => null, text: (t: string, s = 200) => new Response(t, { status: s }), json: (v: unknown) => Response.json(v) };
    const res = await handleBoardRoute("/api/board/review-request", req, ctx as never);
    expect(res!.status).toBe(403);
  });
});
