/**
 * « Merge after review » (ADR 0084): on a repo set to it, the board merges a PR only once another
 * account has approved its LAST commit. Until then the card — and its lot — await a review: a wait with
 * no ceiling, read from the journal's newest `run.merge { wait, review }`, never stored.
 */
import type { BoardDb, BoardEvent, Card, Run } from "./db.ts";
import { runGh, type GitRunner } from "./git.ts";

export type ReviewVerdict = { approved: true; head: string; by: string } | { approved: false; why: string };

/** On a public repo anyone — a passer-by, a review bot — can approve: only these speak for the project. */
export const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

interface RawReview {
  author?: { login?: string };
  authorAssociation?: string;
  state?: string;
  submittedAt?: string;
  commit?: { oid?: string };
}

/**
 * Parse `gh pr view --json author,headRefOid,reviewDecision,reviews`. `reviews`, not `latestReviews`:
 * the latter hides an approval behind the same account's later comment, and gives no commit. Null:
 * unreadable. Pure.
 */
export function reviewVerdict(stdout: string): ReviewVerdict | null {
  let raw: { author?: { login?: string }; headRefOid?: string; reviewDecision?: string; reviews?: RawReview[] };
  try {
    raw = JSON.parse(stdout) as typeof raw;
  } catch {
    return null;
  }
  const { author, headRefOid: head, reviews } = raw;
  if (!author?.login || !head || !Array.isArray(reviews)) return null;
  const last = reviews
    .filter((r) => (r.state === "APPROVED" || r.state === "CHANGES_REQUESTED") && r.author?.login && r.author.login !== author.login && TRUSTED.has(r.authorAssociation ?? ""))
    .sort((a, b) => (a.submittedAt ?? "").localeCompare(b.submittedAt ?? ""))
    .at(-1);
  const wait = (why: string) => ({ approved: false as const, why: `${why} — waiting for a review` });
  if (!last) return wait("no other account has approved the PR yet");
  const by = last.author!.login!;
  if (last.state === "CHANGES_REQUESTED") return wait(`${by} requested changes`);
  if (last.commit?.oid !== head) return wait(`commits were pushed after ${by} approved`);
  // A protected repo may ask for more than one approval: its rule holds too.
  if (raw.reviewDecision === "REVIEW_REQUIRED" || raw.reviewDecision === "CHANGES_REQUESTED") return wait("GitHub's own review rule is not met");
  return { approved: true, head, by };
}

/** Same leading-`-` guard as `prStatusOf`: `gh pr view` takes one positional, no `--`. */
export async function reviewOf(repoPath: string, branch: string, gh: GitRunner = runGh): Promise<ReviewVerdict | null> {
  if (!branch || branch.startsWith("-")) return null;
  try {
    const r = await gh(["pr", "view", branch, "--json", "author,headRefOid,reviewDecision,reviews"], repoPath);
    return r.ok ? reviewVerdict(r.stdout) : null;
  } catch {
    return null;
  }
}

const ENDS = new Set(["run.merge", "run.halted", "card.pr_merged", "card.pr_closed"]);

/**
 * The wait for a review that still holds on a card, from its journal newest first. A pane lost meanwhile
 * (`orphaned`) does not end it: landing the PR needs no agent. Pure.
 */
export function reviewWait(events: BoardEvent[]): BoardEvent | null {
  const last = events.find((e) => ENDS.has(e.type) || (e.type === "card.status" && (e.payload as { to?: string }).to !== "orphaned"));
  return last?.type === "run.merge" && (last.payload as { review?: boolean }).review ? last : null;
}
export const awaitsReview = (events: BoardEvent[]): boolean => reviewWait(events) !== null;

type Members = { card: Card; events: BoardEvent[] }[];

/** A lot with nothing left to do but be reviewed: each open member waits, or cannot start before one that does. Pure. */
export function lotAwaitsReview(run: Run, members: Members): boolean {
  const open = members.filter((m) => m.card.status !== "done" && m.card.status !== "archived");
  const waiting = open.filter((m) => awaitsReview(m.events)).length;
  const full = run.maxParallel != null && waiting >= run.maxParallel;
  return (
    waiting > 0 &&
    open.every(
      ({ card, events }) =>
        awaitsReview(events) || ((card.status === "backlog" || card.status === "ready") && (full || open.some((m) => m.card.id === card.dependsOn))),
    )
  );
}

/** The repo's open lots that hold a place: one that only awaits a review does not. */
export const busyLots = (db: BoardDb, repoPath: string): Run[] =>
  db.listOpenRuns().filter((r) => r.repoPath === repoPath && !lotAwaitsReview(r, db.runMembers(r.id).map((card) => ({ card, events: db.listEvents(card.id, 200) }))));
