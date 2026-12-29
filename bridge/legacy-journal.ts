// TRANSITION — the shared board's branch was called `collie-board` before Herdwise; every write now
// goes to `herdwise-board` (ADR 0080). While the old branch is on the remote it is read on every fetch
// and its lines are united into the new one, so what a machine not yet updated writes is never lost.
// Nothing here writes to the old branch or deletes it: that is the operator's gesture.
//
// All of it lives in this file. To remove it: delete the file and follow the compiler — git.ts
// (receiveJournal, sendJournal, journalBranchOn) and journal-sync.ts (`legacy`, `outdated`, noteDoubleClaims).

import { isJournal, JOURNAL_FILE_RE, JOURNAL_REMOTE_REF, journalFailure, linesOf, revOf, type GitRunner, type JournalFailure } from "./git.ts";

export const LEGACY_BRANCH = "refs/heads/collie-board";
/** The old branch as last fetched; gone once it is deleted on the remote and all of it is on the new one. */
export const LEGACY_REF = "refs/collie-board/legacy";

/** On every commit this version makes: a pair seen signing the new branch is an updated one. */
const PAIR = "Herdwise-Pair";
/** On the commit that moves the board: what the old branch gets after it comes from an old machine. */
const MOVED = "Moved-From";

const isAncestor = async (repo: string, a: string, b: string, git: GitRunner) => (await git(["merge-base", "--is-ancestor", a, b], repo)).ok;

/** The newest commit of `rev`'s history whose message carries `trailer` (a regexp), or null. */
async function signed(repo: string, rev: string, trailer: string, git: GitRunner): Promise<string | null> {
  const r = await git(["rev-list", "-n", "1", "--basic-regexp", `--grep=^${trailer}`, rev], repo);
  return (r.ok && r.stdout.trim()) || null;
}

/** The old branch's tip when some of it is not on the new one yet, else null. */
async function unmerged(repo: string, theirs: string, git: GitRunner): Promise<string | null> {
  const tip = await revOf(repo, LEGACY_REF, git);
  return tip && !(await isAncestor(repo, tip, theirs, git)) ? tip : null;
}

export interface LegacyRead {
  ok: true;
  /** The old branch is on the remote: the transition is on. */
  present: boolean;
  /** Its tip when it holds something the new branch does not, else null: read it too. */
  tip: string | null;
  /** Not yet moved, and force-pushed since last read. */
  rewritten: boolean;
  /** Whether `before` is still whole on the old branch: a new branch that does not descend from it is then no rewrite. */
  covers: boolean;
  /** The pairs that wrote to the old branch after the move and never to the new one: machines to update. */
  outdated: string[];
}

/**
 * Fetch the old branch, right after the new one. `before`: {@link JOURNAL_REMOTE_REF} before that fetch;
 * `absent`: the remote has no new branch. It is then read from the old one, which is how it moves.
 */
export async function receiveLegacy(repo: string, remote: string, before: string | null, absent: boolean, git: GitRunner): Promise<LegacyRead | JournalFailure> {
  const f = await git(["fetch", "--no-tags", "--no-write-fetch-head", remote, `+${LEGACY_BRANCH}:${LEGACY_REF}`], repo);
  if (!f.ok && !/couldn't find remote ref/i.test(f.stderr)) return journalFailure(f.stderr || f.stdout, true);
  const out: LegacyRead = { ok: true, present: false, tip: null, rewritten: false, covers: false, outdated: [] };
  const tip = await revOf(repo, LEGACY_REF, git);
  if (!tip) return out;
  out.present = f.ok && (await isJournal(repo, tip, git));
  const drop = () => git(["update-ref", "-d", LEGACY_REF], repo);
  if (f.ok && !out.present) return await drop(), out; // a branch of that name that is no journal

  if (out.present) {
    out.covers = !!before && (await isAncestor(repo, before, tip, git));
    // Absent and last seen signed by this version: deleted after the move. What is known of it is kept, and sent again.
    if (absent && !(before && (await signed(repo, before, `${PAIR}: `, git)))) {
      out.rewritten = !!before && !out.covers;
      const u = await git(["update-ref", JOURNAL_REMOTE_REF, tip], repo);
      return u.ok ? out : journalFailure(u.stderr);
    }
  }
  const theirs = await revOf(repo, JOURNAL_REMOTE_REF, git);
  if (!theirs) return out;
  out.tip = await unmerged(repo, theirs, git);
  if (!out.present) {
    if (!out.tip) await drop();
    return out;
  }
  out.outdated = await outdatedPairs(repo, theirs, tip, git);
  return out;
}

async function outdatedPairs(repo: string, theirs: string, tip: string, git: GitRunner): Promise<string[]> {
  const move = await signed(repo, theirs, `${MOVED}: `, git);
  const base = move && (await git(["merge-base", move, tip], repo)).stdout.trim();
  if (base === tip) return [];
  const files = base
    ? await git(["diff-tree", "-r", "-z", "--no-renames", "--name-only", base, tip], repo)
    : await git(["ls-tree", "-r", "-z", "--name-only", tip], repo);
  const pairs = new Set(files.stdout.split("\0").map((p) => JOURNAL_FILE_RE.exec(p)?.[2]).filter((p): p is string => !!p));
  const out: string[] = [];
  for (const pair of pairs) if (!(await signed(repo, theirs, `${PAIR}: ${pair}$`, git))) out.push(pair);
  return out;
}

/**
 * What a send adds to the new branch besides this pair's lines: the old branch's (`lines`, by file),
 * with its tip as a `parent` so they are read once. `moving`: the new branch does not exist yet — the
 * commit made now, on the old one's last, creates it.
 */
export async function legacyToUnite(
  repo: string,
  theirs: string | null,
  git: GitRunner,
): Promise<{ ok: true; moving: boolean; parent: string | null; lines: Map<string, string[]> } | JournalFailure> {
  const lines = new Map<string, string[]>();
  if (!theirs) return { ok: true, moving: false, parent: null, lines };
  // No old branch on the remote any more: nothing to move, the next write recreates what is known.
  const moving = (await revOf(repo, LEGACY_REF, git)) !== null && !(await signed(repo, theirs, `${PAIR}: `, git));
  const parent = await unmerged(repo, theirs, git);
  if (parent) {
    const d = await git(["diff-tree", "-r", "-z", "--no-renames", "--name-only", theirs, parent], repo);
    if (!d.ok) return journalFailure(d.stderr);
    for (const path of d.stdout.split("\0")) {
      if (!JOURNAL_FILE_RE.test(path)) continue;
      const blob = await git(["cat-file", "blob", `${parent}:${path}`], repo);
      if (blob.ok) lines.set(path, linesOf(blob.stdout)); // not on the old branch: nothing to unite
    }
  }
  return { ok: true, moving, parent, lines };
}

/** The message of a commit on the new branch, signed by its pair, and marked when it moves the board. */
export function signMessage(message: string, pairId: string, movedFrom: string | null): string {
  return `${message}\n\n${PAIR}: ${pairId}${movedFrom ? `\n${MOVED}: collie-board ${movedFrom}` : ""}`;
}
