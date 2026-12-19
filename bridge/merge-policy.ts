/**
 * Protected branches (ADR 0077): the board never merges into one, by any path — a card's PR, a lot's
 * PR, « PR & done », GitHub's auto-merge armed by the board, a local merge, the Merge tap on a PR on
 * no card. The base tested is the one GitHub announces for the PR (`baseRefName`): a PR is retargeted
 * in one click, so `card.baseRef` proves nothing. Opening the PR stays allowed.
 */

const branchOf = (ref: string) => ref.trim().replace(/^refs\/heads\//, "").replace(/^origin\//, "");

/** The list's entry for « the main branch is protected, and GitHub did not say which it is » (main-branch.ts). */
export const UNKNOWN_MAIN = "";

/** Why the board must not merge into `base`, in one sentence — or null when it may. Pure. */
export function protectedRefusal(protectedBranches: readonly string[], base: string | null | undefined): string | null {
  if (!protectedBranches.length) return null;
  const b = base ? branchOf(base) : "";
  // Something is protected and the base is unknown: refused, never a guessed landing.
  if (!b) return `could not read the PR's base, and this project has protected branches: the board does not merge. The PR stays open.`;
  if (!protectedBranches.some((p) => branchOf(p) === b)) {
    if (!protectedBranches.includes(UNKNOWN_MAIN)) return null;
    return `could not read this project's main branch from GitHub, and it is protected: the board does not merge. The PR stays open — untick the protection if this repo has no GitHub.`;
  }
  return `${b} is protected on this project: the board does not merge into it. The PR stays open — merge it yourself on GitHub.`;
}
