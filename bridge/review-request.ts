// « Ask for a review » on a project in review mode: the operator names a member, or any other one. The
// request is a line of the card's journal, so on a shared repo it reaches the reviewer's board (ADR 0048),
// and it is closed by a review, a merge or a close — which is what lets its alert retract (ADR 0011).

import type { BoardContext } from "./board-routes.ts";
import type { BoardDb, BoardEvent } from "./db.ts";
import { addReviewer, gitUserEmail, runGh, type GitRunner } from "./git.ts";
import { localPart, peopleOnDefaultBranch, type Person } from "./people.ts";
import { openPrsOf, reposOf } from "./prs.ts";
import { TRUSTED } from "./review-gate.ts";
import type { EngineSnapshot } from "./state-engine.ts";

export const REVIEW_REQUESTED = "card.review_requested";
const DONE = "card.review_done";
/** GitHub was asked for this request: once, whatever it answered. */
const NAMED = "card.review_named";
const ENDS = new Set([DONE, "card.pr_merged", "card.pr_closed"]);
const ASK_EVERY_MS = 60_000;
const ROUTE = "/api/board/review-request";

export interface Pending {
  url: string;
  /** The member asked, or null: any other member. */
  to: string | null;
  by: string | null;
  ts: number;
}

type Roster = (repo: string) => Promise<Person[]>;

const oldestFirst = (events: BoardEvent[]) => [...events].sort((a, b) => a.ts - b.ts || a.id - b.id);

/** The newest request nothing has closed since. */
function standing(events: BoardEvent[]): { to: string | null; by: string | null; ts: number; named: boolean } | null {
  let out: ReturnType<typeof standing> = null;
  for (const e of oldestFirst(events)) {
    const p = (e.payload ?? {}) as { to?: unknown; by?: unknown };
    if (e.type === REVIEW_REQUESTED) out = { to: typeof p.to === "string" ? p.to : null, by: typeof p.by === "string" ? p.by : null, ts: e.ts, named: false };
    else if (e.type === NAMED && out) out.named = true;
    else if (ENDS.has(e.type)) out = null;
  }
  return out;
}

const openUrl = (events: BoardEvent[]) => [...openPrsOf(oldestFirst(events)).values()][0]?.url ?? null;

/** A card's review request that a reviewer can act on: standing, and its PR open. Pure. */
export function pendingRequest(events: BoardEvent[]): Pending | null {
  const s = standing(events);
  const url = s && openUrl(events);
  return s && url ? { url, to: s.to, by: s.by, ts: s.ts } : null;
}

/** Whether `me` is asked: named, or any member but the one who asked. `main` folds a person's aliases. Pure. */
export function pendingFor(p: Pending | null, me: string | null | undefined, main: (e: string) => string = (e) => e): boolean {
  if (!p || !me) return false;
  const is = (e: string) => main(e).toLowerCase() === main(me).toLowerCase();
  return !(p.by && is(p.by)) && (p.to === null || is(p.to));
}

async function selfOf(db: BoardDb, repo: string): Promise<string | null> {
  let me = db.peerIdentity(repo);
  if (!me) {
    me = await gitUserEmail(repo);
    db.setPeerIdentity(repo, me);
  }
  return me || null;
}

const loginOf = (roster: Person[], email: string) =>
  roster.find((p) => [p.email, ...p.aliases].some((e) => e.toLowerCase() === email.toLowerCase()))?.github;

export type NameResult = "asked" | "later" | "none" | "failed";

/** Ask GitHub for the named member, once per request. Nothing to ask without a name or a GitHub login. */
async function nameOnGithub(db: BoardDb, repo: string, cardId: string, gh: GitRunner, roster: Roster): Promise<NameResult> {
  const events = db.listEvents(cardId, 10_000);
  const s = standing(events);
  if (!s?.to || s.named) return "none";
  const login = loginOf(await roster(repo), s.to);
  if (!login) return "none";
  const url = openUrl(events);
  if (!url) return "later";
  // Marker FIRST: a bridge dying mid-call must not ask again every minute.
  db.recordEvent(cardId, NAMED, { url });
  const r = await addReviewer(repo, url, login, gh);
  if (!r.ok) console.warn(`[review] ${url}: ${r.error}`);
  return r.ok ? "asked" : "failed";
}

export type RequestResult = { ok: true; github: NameResult } | { ok: false; status: number; error: string };

export async function requestReview(
  db: BoardDb,
  repo: string,
  cardIds: string[],
  to: string | null,
  gh: GitRunner = runGh,
  roster: Roster = peopleOnDefaultBranch,
): Promise<RequestResult> {
  if (!reposOf(db).has(repo)) return { ok: false, status: 403, error: "unknown repo" };
  if (!cardIds.length || cardIds.some((id) => db.getCard(id)?.repoPath !== repo)) return { ok: false, status: 404, error: "no such card on this repo" };
  const by = await selfOf(db, repo);
  let github: NameResult = "none";
  for (const id of cardIds) {
    db.recordEvent(id, REVIEW_REQUESTED, { to, by });
    const r = await nameOnGithub(db, repo, id, gh, roster);
    if (r !== "none") github = r;
  }
  return { ok: true, github };
}

/** Whether GitHub shows the request answered: reviewed since by someone other than the author, or the PR over. Pure. */
export function answered(stdout: string, since: number): boolean {
  let raw: { state?: string; author?: { login?: string }; reviews?: { author?: { login?: string }; authorAssociation?: string; state?: string; submittedAt?: string }[] };
  try {
    raw = JSON.parse(stdout) as typeof raw;
  } catch {
    return false;
  }
  if (raw?.state === "MERGED" || raw?.state === "CLOSED") return true;
  return !!raw?.reviews?.some(
    (r) =>
      (r.state === "APPROVED" || r.state === "CHANGES_REQUESTED") &&
      r.author?.login !== raw.author?.login &&
      TRUSTED.has(r.authorAssociation ?? "") &&
      Date.parse(r.submittedAt ?? "") > since,
  );
}

/** The cards with an open PR and a request still standing. */
function pendingCards(db: BoardDb) {
  return [...openPrsOf(db.listPrEvents()).keys()].flatMap((cardId) => {
    const card = db.getCard(cardId);
    if (!card?.repoPath || card.status === "done" || card.status === "archived") return [];
    const p = pendingRequest(db.listEvents(cardId, 10_000));
    return p && !p.url.startsWith("-") ? [{ card: { ...card, repoPath: card.repoPath }, p }] : [];
  });
}

export class ReviewRequestSweep {
  private readonly asked = new Map<string, number>();
  private busy = false;

  constructor(
    private readonly db: BoardDb,
    private readonly gh: GitRunner = runGh,
    private readonly roster: Roster = peopleOnDefaultBranch,
    private readonly now: () => number = Date.now,
  ) {}

  /** Name the reviewer of a PR that opened since the request, and close the answered ones. Throttled per PR. */
  async run(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      // A lot's cards share a PR: GitHub is read once for them.
      const views = new Map<string, string | null>();
      for (const { card, p } of pendingCards(this.db)) {
        if (!views.has(p.url)) {
          const at = this.asked.get(p.url);
          if (at !== undefined && this.now() - at < ASK_EVERY_MS) continue;
          this.asked.set(p.url, this.now());
          // Only the pair that asked names the reviewer: the others would ask GitHub a second time.
          if (p.by && p.by === this.db.peerIdentity(card.repoPath)) await nameOnGithub(this.db, card.repoPath, card.id, this.gh, this.roster);
          const r = await this.gh(["pr", "view", p.url, "--json", "state,author,reviews"], card.repoPath).catch(() => null);
          views.set(p.url, r?.ok ? r.stdout : null);
        }
        const view = views.get(p.url);
        if (view && answered(view, p.ts)) this.db.recordEvent(card.id, DONE, {});
      }
    } finally {
      this.busy = false;
    }
  }
}

export function reviewRequestHook(db: BoardDb): (snap: EngineSnapshot) => void {
  const sweep = new ReviewRequestSweep(db);
  return (snap) => {
    if (snap.bridge === "disconnected") return;
    void sweep.run().catch((err) => console.warn(`[review] ${(err as Error).message}`));
  };
}

/** Who can be asked (every member but this pair), and the requests standing on the repo. */
export async function reviewersOf(db: BoardDb, repo: string, roster: Roster = peopleOnDefaultBranch) {
  const me = await selfOf(db, repo);
  const ids = db.identities()[repo];
  const file = await roster(repo);
  const main = (e: string) => ids?.names[e]?.email ?? file.find((p) => [p.email, ...p.aliases].includes(e))?.email ?? e;
  const name = (e: string) => file.find((p) => p.email === main(e))?.name ?? ids?.names[e]?.name ?? localPart(e);
  const emails = new Set([...file.map((p) => p.email), ...(ids?.people ?? [])].map(main));
  if (me) emails.delete(main(me));
  return {
    review: db.repoMergeMode(repo) === "review",
    members: [...emails].map((email) => ({ email, name: name(email), github: !!loginOf(file, email) })).sort((a, b) => a.name.localeCompare(b.name)),
    pending: pendingCards(db)
      .filter(({ card }) => card.repoPath === repo)
      .map(({ card, p }) => ({
        cardId: card.id,
        title: card.title,
        url: p.url,
        to: p.to && name(p.to),
        by: p.by && name(p.by),
        forMe: pendingFor(p, me, main),
      })),
  };
}

/** `GET|POST /api/board/review-request`. Asking is the operator's gesture: a pane reads, never asks. */
export async function handleReviewRequestRoute(
  pathname: string,
  req: Request,
  ctx: Pick<BoardContext, "db" | "guard" | "json" | "text">,
  pane: string | null,
): Promise<Response | null> {
  if (pathname !== ROUTE) return null;
  if (req.method === "GET") {
    const denied = ctx.guard("read");
    if (denied) return denied;
    const repo = new URL(req.url).searchParams.get("repo");
    if (!repo || !reposOf(ctx.db).has(repo)) return ctx.text("unknown repo", 404);
    return ctx.json(await reviewersOf(ctx.db, repo));
  }
  if (req.method !== "POST") return ctx.text("method not allowed", 405);
  if (pane) return ctx.text("asking for a review is the operator's gesture — an agent pane may not", 403);
  const denied = ctx.guard("write");
  if (denied) return denied;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return ctx.text("bad body", 400);
  }
  const { repo, cards, to } = (body ?? {}) as { repo?: unknown; cards?: unknown; to?: unknown };
  if (typeof repo !== "string" || !Array.isArray(cards) || !cards.every((c): c is string => typeof c === "string")) return ctx.text("repo and cards required", 400);
  if (to !== undefined && to !== null && typeof to !== "string") return ctx.text("to must be a member, or null", 400);
  const r = await requestReview(ctx.db, repo, cards, to || null);
  return r.ok ? ctx.json(r) : ctx.json({ error: r.error }, r.status as 403 | 404);
}
