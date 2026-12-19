// « After review » (ADR 0085): the auto-merges the board armed before the switch would still merge on
// green with nobody having approved. What the board armed is read from the journal, so one armed by hand
// on GitHub is never touched — and whatever is still « armed » there is what the settings must name.

import type { BoardDb } from "./db.ts";
import { runGh, type GitRunner } from "./git.ts";
import { openPrsOf } from "./prs.ts";

export interface ArmedPr {
  title: string;
  url: string | null;
}

/** The repo's open PRs the board armed and has not disarmed, cards' and lots' alike. */
function armed(db: BoardDb, repo: string) {
  const events = db.listPrEvents();
  return [...openPrsOf(events)].flatMap(([cardId, pr]) => {
    const card = pr.autoMerge === "armed" ? db.getCard(cardId) : null;
    if (card?.repoPath !== repo) return [];
    // The branch that was armed: a lot's PR is on the lot's branch, not on its closer card's.
    const payload = events.findLast((e) => e.cardId === cardId && e.type === "card.automerge_armed")?.payload;
    const branch = String((payload as { branch?: unknown } | null)?.branch ?? "");
    return [{ cardId, branch, title: card.title, url: pr.url }];
  });
}

export const stillArmed = (db: BoardDb, repo: string): ArmedPr[] => armed(db, repo).map(({ title, url }) => ({ title, url }));

/** True when nothing is left to merge on green: disarmed now, already so, or the PR is over. */
async function disarm(repo: string, branch: string, gh: GitRunner): Promise<boolean> {
  // A branch is `gh`'s one positional: a leading `-` would read as a flag.
  if (!branch || branch.startsWith("-")) return false;
  try {
    if ((await gh(["pr", "merge", branch, "--disable-auto"], repo)).ok) return true;
    const view = await gh(["pr", "view", branch, "--json", "state,autoMergeRequest"], repo);
    if (!view.ok) return false;
    const pr = JSON.parse(view.stdout) as { state?: string; autoMergeRequest?: unknown };
    return pr.state === "MERGED" || pr.state === "CLOSED" || pr.autoMergeRequest === null;
  } catch {
    return false;
  }
}

/** Never throws: a PR GitHub would not disarm stays « armed » in the journal, hence in {@link stillArmed}. */
export async function disarmAutoMerge(db: BoardDb, repo: string, gh: GitRunner = runGh): Promise<void> {
  await Promise.all(
    armed(db, repo).map(async ({ cardId, branch }) => {
      if (await disarm(repo, branch, gh)) db.recordEvent(cardId, "card.automerge_disarmed", { branch });
    }),
  );
}
