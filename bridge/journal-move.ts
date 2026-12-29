// A shared board changing remote (ADR 0092). What the local refs hold was read from, or sent to, ONE
// remote; on another one the operator says what goes. The remote is remembered beside the refs, not in
// the database: a restored backup would bring back the setting without the refs it speaks of.

import { createHash } from "node:crypto";

import { JOURNAL_BRANCH, JOURNAL_REF, JOURNAL_REMOTE_REF, journalFailure, linesOf, okRemote, revOf, runGit, type GitRunner, type JournalFailure } from "./git.ts";
import { LEGACY_REF } from "./legacy-journal.ts";

/** What goes to the new remote: the board as it is now, or the old remote's whole history. */
export type HistoryChoice = "now" | "all";
export const isHistoryChoice = (v: unknown): v is HistoryChoice => v === "now" || v === "all";

export const HISTORY_REFUSAL =
  'this board was already shared on another remote: say what goes to this one — `history: "now"` (the board as it is, without its past) or `history: "all"` (its whole history, for good)';

/** A blob naming the remote the refs belong to, by a hash of its URLs: an URL may carry a token. */
const ON_REF = "refs/collie-board/on";
/** The refs of a remote left with « À partir de maintenant », one per commit: never sent, never deleted. */
const KEPT = "refs/collie-board/kept";
const REFS = [JOURNAL_REF, JOURNAL_REMOTE_REF, LEGACY_REF];

const noted = async (repo: string, git: GitRunner): Promise<string | null> => {
  const r = await git(["cat-file", "blob", ON_REF], repo);
  return r.ok ? r.stdout.trim() : null;
};

async function fingerprint(repo: string, remote: string, git: GitRunner): Promise<string | null> {
  if (!okRemote(remote)) return null;
  const fetch = await git(["remote", "get-url", "--all", remote], repo);
  const push = await git(["remote", "get-url", "--push", "--all", remote], repo);
  return fetch.ok && push.ok ? createHash("sha256").update(`${fetch.stdout}\0${push.stdout}`).digest("hex") : null;
}

/** Whether sharing on `remote` leaves the one the local journal belongs to. `share`: the remote shared on now. When it cannot tell, yes. */
export async function journalMoves(repo: string, remote: string, share: string | null, git: GitRunner = runGit): Promise<boolean> {
  const on = await noted(repo, git);
  if (on) return on !== (await fingerprint(repo, remote, git));
  if (share) return share !== remote;
  for (const ref of REFS) if (await revOf(repo, ref, git)) return true;
  return false;
}

/** Note that the local journal belongs to `remote`. `keep`: only when nothing is noted (a share older than this note). */
export async function noteJournalRemote(repo: string, remote: string, keep = false, git: GitRunner = runGit): Promise<void> {
  if (keep && (await noted(repo, git))) return;
  const on = await fingerprint(repo, remote, git);
  const h = on ? await git(["hash-object", "-w", "--stdin"], repo, on) : null;
  if (h?.ok) await git(["update-ref", ON_REF, h.stdout.trim()], repo);
}

/** Put the old remote's refs out of the way of every send, kept under {@link KEPT}. Returns how to put them back. */
export async function setJournalAside(repo: string, git: GitRunner = runGit): Promise<() => Promise<void>> {
  const must = async (args: string[]) => {
    const r = await git(args, repo);
    if (!r.ok) throw new Error(journalFailure(r.stderr).error);
  };
  const old = new Map<string, string | null>();
  for (const ref of REFS) old.set(ref, await revOf(repo, ref, git));
  for (const sha of old.values()) if (sha) await must(["update-ref", `${KEPT}/${sha}`, sha]);
  // Checked: a ref still there would carry the old history out.
  for (const [ref, sha] of old) if (sha) await must(["update-ref", "-d", ref]);
  return async () => {
    for (const [ref, sha] of old) await git(sha ? ["update-ref", ref, sha] : ["update-ref", "-d", ref], repo);
  };
}

/** The refs set aside, for what an old discussion still reads from them. */
export async function keptJournals(repo: string, git: GitRunner = runGit): Promise<string[]> {
  const r = await git(["for-each-ref", "--format=%(refname)", KEPT], repo);
  return r.ok ? linesOf(r.stdout) : [];
}

/** « Tout l'historique » on a remote with no board: create its branch from the last known state, commits included. */
export async function publishJournal(repo: string, remote: string, git: GitRunner = runGit): Promise<{ ok: true } | JournalFailure> {
  const p = await git(["push", "--porcelain", "--no-verify", remote, `${JOURNAL_REMOTE_REF}:${JOURNAL_BRANCH}`], repo);
  return p.ok ? { ok: true } : journalFailure(`${p.stdout}\n${p.stderr}`);
}
