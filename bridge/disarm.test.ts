import { describe, expect, it } from "bun:test";

import { BoardDb } from "./db.ts";
import { disarmAutoMerge, stillArmed } from "./disarm.ts";
import type { GitRunner } from "./git.ts";
import { openPrsOf } from "./prs.ts";
import { awaitsMerge, stepFor } from "./run.ts";

function armed(db: BoardDb, title: string, branch: string, repoPath = "/repo") {
  const card = db.createCard({ title, repoPath, baseRef: "main" });
  db.recordEvent(card.id, "card.pr_opened", { branch, url: `https://gh/pull/${title}` });
  db.recordEvent(card.id, "card.automerge_armed", { branch });
  return card;
}

const ok = { ok: true, stdout: "", stderr: "" };
const down = { ok: false, stdout: "", stderr: "HTTP 504" };

describe("disarmAutoMerge — « after review » disarms what the board armed", () => {
  it("disarms the open PRs of the repo's cards and lots, and nothing else", async () => {
    const db = new BoardDb(":memory:");
    const card = armed(db, "card", "board/x");
    armed(db, "lot", "board/lot-1");
    armed(db, "elsewhere", "board/y", "/other");
    const merged = armed(db, "merged", "board/m");
    db.recordEvent(merged.id, "card.pr_merged", {});
    // Armed by hand on GitHub: the journal holds the PR, never an arming.
    const hand = db.createCard({ title: "hand", repoPath: "/repo" });
    db.recordEvent(hand.id, "card.pr_opened", { branch: "board/hand", url: "https://gh/pull/9" });
    const calls: string[][] = [];
    await disarmAutoMerge(db, "/repo", async (args) => (calls.push(args), ok));
    expect(calls.sort()).toEqual([["pr", "merge", "board/lot-1", "--disable-auto"], ["pr", "merge", "board/x", "--disable-auto"]]);
    expect(stillArmed(db, "/repo")).toEqual([]);
    expect(openPrsOf(db.listPrEvents()).get(card.id)?.autoMerge).toBeUndefined();
    // Its successor still waits: the PR is open, not merged.
    expect(awaitsMerge(db.listEvents(card.id))).toBe(true);
  });

  it("sends a card not yet filed back to the land step, where review is waited for", async () => {
    const db = new BoardDb(":memory:");
    const card = db.createCard({ title: "t", repoPath: "/repo", baseRef: "main" });
    db.recordEvent(card.id, "card.status", { to: "review" });
    db.recordEvent(card.id, "run.decision", { runId: "r", decision: "finished" });
    db.recordEvent(card.id, "card.pr_opened", { url: "https://gh/pull/1" });
    db.recordEvent(card.id, "card.automerge_armed", { branch: "board/x" });
    const step = () => stepFor({ id: "r", integration: "card" } as never, { ...card, status: "orphaned" }, db.listEvents(card.id), { session: null, gated: false, maxRounds: 3 } as never)?.kind;
    expect(step()).toBe("file");
    await disarmAutoMerge(db, "/repo", async () => ok);
    expect(step()).toBe("land");
  });

  it("keeps a PR GitHub would not disarm, named", async () => {
    const db = new BoardDb(":memory:");
    armed(db, "card", "board/x");
    await disarmAutoMerge(db, "/repo", async () => down);
    expect(stillArmed(db, "/repo")).toEqual([{ title: "card", url: "https://gh/pull/card" }]);
    await disarmAutoMerge(db, "/repo", async () => {
      throw new Error("ENOENT: gh");
    });
    expect(stillArmed(db, "/repo")).toHaveLength(1);
  });

  it("takes a refusal on a PR no longer armed, or no longer open, as done", async () => {
    for (const view of [{ state: "OPEN", autoMergeRequest: null }, { state: "MERGED", autoMergeRequest: null }]) {
      const db = new BoardDb(":memory:");
      armed(db, "card", "board/x");
      const gh: GitRunner = async (args) => (args[1] === "view" ? { ...ok, stdout: JSON.stringify(view) } : down);
      await disarmAutoMerge(db, "/repo", gh);
      expect(stillArmed(db, "/repo")).toEqual([]);
    }
  });
});
