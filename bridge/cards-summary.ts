// `GET /api/cards?view=summary` — the list screens' card list (audit perf #4).
//
// The plain `/api/cards` stays as it is: it is public API and its consumers read it (ADR 0013). This
// is a view BESIDE it, for the home and the Board, which read neither the spec, the criteria nor the
// raw input, and show only a few finished cards. Pure, so `bun test` covers it.

import type { CardView } from "./cards.ts";

/** Finished cards kept per repo — the Board's Done column shows this many before « see the others ». */
export const DONE_KEPT = 5;
const WEEK = 7 * 24 * 3600 * 1000;

/** A card without its bulky text: the spec's first line and the number of criteria stand in for it. */
export type CardSummary = Omit<CardView, "spec" | "acceptance" | "rawInput"> & {
  specLine: string | null;
  acceptanceCount: number;
};

/** What the lists read of a FINISHED card: its tile, the filters, its place in a progress bar, a cited title. */
const DONE_FIELDS = [
  "id", "title", "status", "repoPath", "phaseId", "parentId", "position", "createdAt", "updatedAt",
  "tag", "origin", "category", "createdBy", "assignee", "claim", "runtime",
] as const satisfies readonly (keyof CardView)[];

/** A finished card in the summary: {@link DONE_FIELDS}, a null one left out (the web puts it back, `fetchCardsSummary`). */
export type DoneCardSummary = Pick<CardView, "id" | "title" | "status" | "updatedAt"> & Partial<Pick<CardView, (typeof DONE_FIELDS)[number]>>;

/** What the screens count over EVERY finished card, kept in the list or not. */
export interface CardCounts {
  /** Done, updated in the last 7 days — the home KPI (containers included, as the full list counts them). */
  delivered: number;
  /** Done steps (containers excluded, as the Done column does) per repo; `""` for a card with none. */
  doneByRepo: Record<string, number>;
  /** Done steps per phase id — the phase pills' "n done". */
  doneByPhase: Record<string, number>;
}

/** The first line of a spec, without markdown marks. Same rule as web/src/lib/project-facts.tsx. */
export function specLine(spec: string | null): string | null {
  const line = (spec ?? "").split("\n").map((l) => l.replace(/^[#>*\-\s`]+/, "").trim()).find(Boolean);
  return line ? line.slice(0, 160) : null;
}

/** What one project's readers want of a finished card on top: its place in a lot, « after X », its age in its status,
 *  and its own template / flow (the assistant's `project_roadmap`). */
const PROJECT_FIELDS = [...DONE_FIELDS, "runId", "dependsOn", "statusSince", "templateId", "pipelineId"] as const satisfies readonly (keyof CardView)[];

export function summarize(card: CardView, doneFields: readonly (keyof CardView)[] = DONE_FIELDS): CardSummary | DoneCardSummary {
  if (card.status === "done") return Object.fromEntries(doneFields.filter((k) => card[k] != null).map((k) => [k, card[k]])) as unknown as DoneCardSummary;
  const { spec, acceptance, rawInput: _raw, ...rest } = card;
  return { ...rest, specLine: specLine(spec), acceptanceCount: acceptance.length };
}

/** The counts over every finished card; `parents`: the containers, which are not steps. */
function countDone(cards: CardView[], parents: ReadonlySet<string>, now: number): CardCounts {
  const counts: CardCounts = { delivered: 0, doneByRepo: {}, doneByPhase: {} };
  for (const c of cards) {
    if (c.status !== "done") continue;
    if (now - c.updatedAt < WEEK) counts.delivered++;
    if (parents.has(c.id)) continue;
    const repo = c.repoPath ?? "";
    counts.doneByRepo[repo] = (counts.doneByRepo[repo] ?? 0) + 1;
    if (c.phaseId) counts.doneByPhase[c.phaseId] = (counts.doneByPhase[c.phaseId] ?? 0) + 1;
  }
  return counts;
}

/**
 * Which cards the summary carries, and the counts over the rest. Every unfinished card; a finished one
 * only while something on screen still needs it:
 * - the DONE_KEPT newest steps of its repo (the repo's place in the home's order), and every step finished this
 *   week (the Board's Fini column);
 * - a step of a phase still open, or of a phase / dictation that still has work left (the progress bars
 *   draw every step of those, and a container with none of its steps listed would read as a step);
 * - the parent or the predecessor of an unfinished card (its name, and "is the dependency met").
 * A finished container kept by none of its children is dropped: without them it would read as a step.
 */
export function cardsSummary(
  cards: CardView[],
  openPhaseIds: ReadonlySet<string>,
  now = Date.now(),
): { cards: (CardSummary | DoneCardSummary)[]; counts: CardCounts } {
  const parents = new Set(cards.map((c) => c.parentId).filter((id): id is string => !!id));
  const live = cards.filter((c) => c.status !== "done");
  const livePhases = new Set(live.map((c) => c.phaseId).filter(Boolean));
  // A dictation still open: its container is unfinished, or one of its steps is.
  const liveParents = new Set([...live.map((c) => c.id), ...live.map((c) => c.parentId)].filter(Boolean));
  const linked = new Set(live.flatMap((c) => [c.parentId, c.dependsOn]).filter(Boolean));

  const newest = new Map<string, CardView[]>();
  const keep = new Set<string>();
  for (const c of cards) {
    if (c.status !== "done") continue;
    if (linked.has(c.id)) keep.add(c.id);
    if (parents.has(c.id)) continue;
    const repo = c.repoPath ?? "";
    newest.set(repo, [...(newest.get(repo) ?? []), c]);
    // The Board's Fini column lists this week's steps (web/src/lib/tile-state.ts doneThisWeek).
    if (now - c.updatedAt < WEEK) keep.add(c.id);
    if (c.phaseId && (openPhaseIds.has(c.phaseId) || livePhases.has(c.phaseId))) keep.add(c.id);
    if (c.parentId && liveParents.has(c.parentId)) keep.add(c.id);
  }
  for (const own of newest.values()) {
    for (const c of own.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, DONE_KEPT)) keep.add(c.id);
  }
  // A kept step keeps its finished container, so the step still reads as part of it.
  for (const c of cards) if (keep.has(c.id) && c.parentId) keep.add(c.parentId);

  return { cards: cards.filter((c) => c.status !== "done" || keep.has(c.id)).map((c) => summarize(c)), counts: countDone(cards, parents, now) };
}

/** What decides, for a repo's project page, which steps of a validated phase it still shows by name. */
export interface ProjectScope {
  /** The repo's validated phases. */
  closedPhaseIds: ReadonlySet<string>;
  /** The repo's lots: the phase each is in, and whether it is over. */
  lots: readonly { id: string; phaseId: string | null; finished: boolean }[];
  /** Cards named elsewhere on the page (the open objective's). */
  cited: ReadonlySet<string>;
}

/**
 * `?view=summary&repo=` — the cards of ONE repo's project page: every one but the steps of its validated
 * phases, which `counts.doneByPhase` counts and `&done=all` reads when one is unfolded. Such a step stays when
 * the page shows it elsewhere: its lot is unfinished or sits outside a validated phase, the objective names it,
 * or a listed card follows it. A listed step keeps its container, and a listed container at least one step —
 * without any it would read as a step.
 */
export function projectSummary(cards: CardView[], scope: ProjectScope, now = Date.now()): ReturnType<typeof cardsSummary> {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const kids = new Map<string, CardView[]>();
  for (const c of cards) if (c.parentId && byId.has(c.parentId)) kids.set(c.parentId, [...(kids.get(c.parentId) ?? []), c]);
  const liveRuns = new Set(cards.filter((c) => c.status !== "done").map((c) => c.runId));
  const shownRuns = new Set(
    scope.lots.filter((l) => !l.finished || !l.phaseId || !scope.closedPhaseIds.has(l.phaseId) || liveRuns.has(l.id)).map((l) => l.id),
  );
  const shown = cards.filter(
    (c) =>
      c.status !== "done" ||
      scope.cited.has(c.id) ||
      (!kids.has(c.id) && (!c.phaseId || !scope.closedPhaseIds.has(c.phaseId) || (!!c.runId && shownRuns.has(c.runId)))),
  );
  const keep = new Set<string>();
  const add = (id: string | null): void => {
    const c = id ? byId.get(id) : undefined;
    if (!c || keep.has(c.id)) return;
    keep.add(c.id);
    add(c.parentId);
  };
  for (const c of shown) (add(c.id), add(c.dependsOn));
  // A Set hands over what is added while it is walked: a step added here that is itself a container gets its own.
  for (const id of keep) {
    const own = kids.get(id);
    if (own && !own.some((k) => keep.has(k.id))) for (const k of own) add(k.id);
  }
  return { cards: cards.filter((c) => keep.has(c.id)).map((c) => summarize(c, PROJECT_FIELDS)), counts: countDone(cards, new Set(kids.keys()), now) };
}

/** `&done=all`: every card, finished ones as light as on the project page. */
export const everyCard = (cards: CardView[], now = Date.now()): ReturnType<typeof cardsSummary> => ({
  cards: cards.map((c) => summarize(c, PROJECT_FIELDS)),
  counts: countDone(cards, new Set(cards.map((c) => c.parentId).filter((id): id is string => !!id)), now),
});
