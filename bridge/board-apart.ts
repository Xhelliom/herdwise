// A board shared on another repository than the code's (ADR 0094): what the board writes by itself in the
// code's repository then says nothing the board holds. One question here, asked by every place that writes.

import type { BoardDb, Card } from "./db.ts";
import { normalizeRemote, remoteAddresses, runGit, type GitRunner } from "./git.ts";

type ShareDb = Pick<BoardDb, "repoShare">;

/**
 * Whether the board leaves for another repository than the code's (`origin`; without one, any remote).
 * Judged on the addresses, fetch and push, never on the remote's name. One that cannot be read, or that
 * differs from the others, counts as apart: that side publishes nothing. Not shared: no git call.
 */
export async function boardApart(db: ShareDb, repo: string | null | undefined, git: GitRunner = runGit): Promise<boolean> {
  const share = repo ? db.repoShare(repo) : null;
  if (!repo || !share) return false;
  const all = await remoteAddresses(repo, git);
  const code = all.get("origin") ?? [...all.values()].flat();
  const board = all.get(share);
  return !board || new Set([...code, ...board].map((url) => normalizeRemote(url) ?? url)).size !== 1;
}

/** The card as the code's repository may see it: its title, and a reference in place of the request and criteria. */
export async function outwardCard<T extends Pick<Card, "id" | "repoPath" | "spec" | "acceptance">>(db: ShareDb, card: T, git?: GitRunner): Promise<T> {
  return (await boardApart(db, card.repoPath, git)) ? { ...card, spec: `Carte Herdwise ${card.id.slice(0, 8)}`, acceptance: [] } : card;
}

export const APART_RULE =
  "This project's board is private to its members, the code's repository is not: in a commit message, a branch name or a PR, never quote or summarise a discussion, the request or the criteria. Say what the code does.";

/** {@link APART_RULE} as the end of an agent's opening prompt, or nothing. */
export const apartRule = async (db: ShareDb, repo: string | null | undefined): Promise<string> => ((await boardApart(db, repo)) ? `\n\n${APART_RULE}` : "");
