// `GET /api/cards?view=summary` with `repo=` (one project page's cards) and / or `done=all` (the finished ones
// too): the db reads around the pure views of cards-summary.ts.

import type { CardView } from "./cards.ts";
import { everyCard, projectSummary } from "./cards-summary.ts";
import type { BoardDb } from "./db.ts";
import { goalView } from "./goal-routes.ts";

/** `repos`: every repo with a card and when one last moved — the header's project menu, which one repo's cards cannot fill. */
export function projectCards(db: BoardDb, all: CardView[], repo: string | null, everyDone: boolean) {
  const moved = new Map<string, number>();
  for (const c of all) if (c.repoPath) moved.set(c.repoPath, Math.max(moved.get(c.repoPath) ?? 0, c.updatedAt));
  const repos = [...moved].map(([repoPath, updatedAt]) => ({ repoPath, updatedAt }));
  const cards = repo ? all.filter((c) => c.repoPath === repo) : all;
  if (everyDone || !repo) return { ...everyCard(cards), repos };
  const scope = {
    closedPhaseIds: new Set(db.listPhases(repo).filter((p) => p.closedAt != null).map((p) => p.id)),
    lots: db.listRuns(repo).map((r) => ({ id: r.id, phaseId: r.phaseId, finished: db.runFinished(r.id) })),
    cited: new Set(db.listGoals(repo).filter((g) => g.endedAt === null).flatMap((g) => goalView(db, g, null).spent.cardIds)),
  };
  return { ...projectSummary(cards, scope), repos };
}
