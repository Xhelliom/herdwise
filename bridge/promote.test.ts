import { describe, expect, it } from "bun:test";

import { BoardDb } from "./db.ts";
import type { GitRunner } from "./git.ts";
import { isPromotionPr, promote, promotionTargets } from "./promote.ts";

const REPO = "/r";
const ok = (stdout = "") => ({ ok: true as const, stdout, stderr: "", code: 0 });

/** A fake GitHub: `merged` is the last merged promotion's date, `open` the PR `gh pr create` leaves behind. */
function fakes({ ahead = 3, unpushed = 0, mergedAt = null as number | null } = {}) {
  const calls: string[][] = [];
  let open: { number: number; url: string } | null = null;
  const gh: GitRunner = async (args) => {
    calls.push(args);
    if (args[1] === "list" && args.includes("merged")) return ok(JSON.stringify(mergedAt ? [{ mergedAt: new Date(mergedAt).toISOString() }] : []));
    if (args[1] === "list") return ok(JSON.stringify(open ? [open] : []));
    if (args[1] === "create") {
      open = { number: 7, url: "https://github.com/o/r/pull/7" };
      return ok(`${open.url}\n`);
    }
    return ok();
  };
  const git: GitRunner = async (args) => (args[0] === "rev-list" ? ok(`${args[2]!.endsWith("..refs/remotes/origin/dev") ? ahead : unpushed}\n`) : ok("abc\n"));
  const body = () => {
    const last = calls.filter((c) => c[1] === "create" || c[1] === "edit").at(-1)!;
    return last[last.indexOf("--body") + 1]!;
  };
  return { gh, git, calls, body };
}

function board(now: () => number = Date.now) {
  const db = new BoardDb(":memory:", now);
  db.setRepoWorkBranch(REPO, "dev");
  db.setRepoProtectedBranches(REPO, ["main"]);
  return db;
}
const card = (db: BoardDb, title: string, phaseId?: string) =>
  db.createCard({ title, repoPath: REPO, baseRef: "dev", ...(phaseId ? { phaseId } : {}) });

describe("promotionTargets / isPromotionPr", () => {
  it("needs a work branch and a protected branch other than it", () => {
    expect(promotionTargets(null, ["main"])).toEqual([]);
    expect(promotionTargets("main", ["main"])).toEqual([]);
    expect(promotionTargets("dev", ["", "main", "prod", "dev"])).toEqual(["main", "prod"]);
  });
  it("is the work branch → a protected branch, and nothing else", () => {
    expect(isPromotionPr("dev", "main", "dev", ["main"])).toBe(true);
    expect(isPromotionPr("feat", "main", "dev", ["main"])).toBe(false);
    expect(isPromotionPr("dev", "next", "dev", ["main"])).toBe(false);
  });
});

describe("promote", () => {
  it("opens one PR, then updates it on the second tap", async () => {
    const db = board();
    const f = fakes();
    db.recordEvent(card(db, "Bouton").id, "card.merged", { base: "dev" });
    expect(await promote(db, REPO, undefined, f.gh, f.git)).toMatchObject({ ok: true, state: "opened", number: 7 });
    expect(await promote(db, REPO, undefined, f.gh, f.git)).toMatchObject({ ok: true, state: "updated", number: 7 });
    expect(f.calls.filter((c) => c[1] === "create")).toHaveLength(1);
    expect(f.calls.filter((c) => c[1] === "edit")).toHaveLength(1);
    expect(f.body()).toContain("merge commit");
  });

  it("lists the cards merged into the work branch since the last promotion, by phase", async () => {
    let now = 1000;
    const db = board(() => now);
    const phase = db.createPhase({ repoPath: REPO, name: "Phase A" });
    const old = card(db, "Ancienne");
    db.recordEvent(old.id, "card.merged", { base: "dev" });
    now = 3000;
    db.recordEvent(card(db, "Directe", phase.id).id, "card.merged", { base: "dev" });
    const viaPr = card(db, "Par PR");
    db.recordEvent(viaPr.id, "card.pr_opened", { base: "dev", url: "u" });
    db.recordEvent(viaPr.id, "card.pr_merged", { url: "u", mergedAt: 2500 });
    const hotfix = card(db, "Correctif main");
    db.recordEvent(hotfix.id, "card.pr_opened", { base: "main", url: "v" });
    db.recordEvent(hotfix.id, "card.pr_merged", { url: "v" });
    const f = fakes({ mergedAt: 2000 });
    await promote(db, REPO, undefined, f.gh, f.git);
    expect(f.body()).toContain("### Phase A\n- Directe");
    expect(f.body()).toContain("- Par PR");
    expect(f.body()).not.toContain("Ancienne");
    expect(f.body()).not.toContain("Correctif main");
  });

  it("says there is nothing to send, and opens nothing", async () => {
    const f = fakes({ ahead: 0 });
    expect(await promote(board(), REPO, undefined, f.gh, f.git)).toEqual({ ok: true, state: "nothing" });
    expect(f.calls.some((c) => c[1] === "create")).toBe(false);
  });

  it("refuses a work branch that is not pushed", async () => {
    const f = fakes({ unpushed: 2 });
    expect(await promote(board(), REPO, undefined, f.gh, f.git)).toMatchObject({ ok: false, status: 409 });
  });

  it("asks which one among several protected branches", async () => {
    const db = board();
    db.setRepoProtectedBranches(REPO, ["main", "prod"]);
    const f = fakes();
    expect(await promote(db, REPO, undefined, f.gh, f.git)).toMatchObject({ ok: false, status: 400 });
    expect(await promote(db, REPO, "other", f.gh, f.git)).toMatchObject({ ok: false, status: 400 });
    expect(await promote(db, REPO, "prod", f.gh, f.git)).toMatchObject({ ok: true, state: "opened" });
  });
});
