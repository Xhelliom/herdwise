// « Préparer la mise en prod » : UNE PR branche de travail → branche protégée, ouverte puis mise à jour,
// dont le corps liste les cartes fusionnées depuis la dernière. Le board ne la fusionne jamais (ADR 0077 :
// sa base est protégée) et l'app ne montre pas de Merge (`isPromotionPr`). Aucun modèle.

import { boardApart } from "./board-apart.ts";
import { PANE_HEADER, type BoardContext } from "./board-routes.ts";
import type { BoardDb, BoardEvent, Card } from "./db.ts";
import { createPr, editPrTitle, fetchBase, runGh, runGit, type GitRunner } from "./git.ts";
import { guardedBranches } from "./main-branch.ts";
import { UNKNOWN_MAIN } from "./merge-policy.ts";
import { samePath } from "./paths.ts";

export const PROMOTE_ROUTE = "/api/repos/promote";

/** Where the work branch can be promoted to: every other protected branch. Pure. */
export const promotionTargets = (work: string | null, guarded: readonly string[]): string[] =>
  work ? [...new Set(guarded.filter((b) => b !== UNKNOWN_MAIN && b !== work))] : [];

/** Whether a PR is the promotion one. An unreadable main name counts as a match: no Merge button on a doubt. Pure. */
export const isPromotionPr = (head: string, base: string, work: string | null, guarded: readonly string[]): boolean =>
  !!work && head === work && base !== work && (guarded.includes(base) || guarded.includes(UNKNOWN_MAIN));

/** The base a card's PR or local merge landed on, as far as the journal says. */
const baseOf = (db: BoardDb, card: Card, e: BoardEvent): string | null => {
  const str = (p: unknown) => (p as { base?: unknown } | null)?.base;
  if (e.type === "card.merged") return (str(e.payload) as string | undefined) ?? null;
  const opened = db.listEvents(card.id, 500).find((x) => (x.type === "card.pr_opened" || x.type === "card.pr_updated") && str(x.payload));
  return (str(opened?.payload) as string | undefined) ?? (card.runId ? db.getRun(card.runId)?.lotBase : null) ?? card.baseRef;
};

/** The cards that reached `work` after `since`. A one-PR lot's members come with the lot's PR. */
export function promotedCards(db: BoardDb, repo: string, work: string, since: number): Card[] {
  const out = new Map<string, Card>();
  for (const e of [...db.listEventsSince("card.pr_merged", since), ...db.listEventsSince("card.merged", since)]) {
    const card = e.cardId ? db.getCard(e.cardId) : null;
    if (!card?.repoPath || !samePath(card.repoPath, repo)) continue;
    if (((e.payload as { mergedAt?: number } | null)?.mergedAt ?? e.ts) <= since) continue;
    const run = card.runId ? db.getRun(card.runId) : null;
    const members = run?.lotBranch && e.type === "card.pr_merged" ? db.runMembers(run.id).filter((m) => db.listEvents(m.id, 500).some((x) => x.type === "card.lot_merged")) : [];
    if (members.length && run!.lotBase === work) for (const m of members) out.set(m.id, m);
    if (baseOf(db, card, e) === work) out.set(card.id, card);
  }
  return [...out.values()];
}

// GitHub refuses a body over 65 536 characters: the first promotion lists the whole history.
const MAX_LINES = 300;

/** The PR's body: one line per card, grouped by phase; `phases` null (a board kept apart, ADR 0094): titles only. Pure. */
export function promotionBody(work: string, target: string, cards: Card[], phases: { id: string; name: string }[] | null): string {
  const known = new Set(phases?.map((p) => p.id));
  const groups = !phases ? [{ name: null, of: cards }] : [...phases.map((p) => ({ name: p.name, of: cards.filter((c) => c.phaseId === p.id) })), { name: "Hors phase", of: cards.filter((c) => !c.phaseId || !known.has(c.phaseId)) }];
  const lines: string[] = [];
  let left = MAX_LINES;
  for (const g of groups) {
    const shown = g.of.slice(0, left);
    if (shown.length) lines.push("", ...(g.name === null ? [] : [`### ${g.name}`]), ...shown.map((c) => `- ${c.title.replace(/\s+/g, " ")}`));
    left -= shown.length;
  }
  if (cards.length > MAX_LINES) lines.push("", `… et ${cards.length - MAX_LINES} autres cartes.`);
  return [
    `Mise en prod : \`${work}\` → \`${target}\`.`,
    "",
    "**À fusionner avec « Create a merge commit »** : un squash ou un rebase ferait diverger les deux branches.",
    ...(lines.length ? lines : ["", "Aucune carte du board dans cette mise en prod."]),
  ].join("\n");
}

export type PromoteResult =
  | { ok: true; state: "opened" | "updated"; url: string | null; number: number | null }
  | { ok: true; state: "nothing" }
  | { ok: false; status: number; error: string };

const fail = (status: number, error: string): PromoteResult => ({ ok: false, status, error });

/** `gh pr list` from `work` into `target`, or null when GitHub cannot be read. */
async function listBetween(repo: string, state: "open" | "merged", work: string, target: string, gh: GitRunner): Promise<{ number: number; url: string; mergedAt?: string }[] | null> {
  const r = await gh(["pr", "list", "--state", state, "--head", work, "--base", target, "--limit", "1", "--json", "number,url,mergedAt"], repo);
  try {
    return r.ok ? JSON.parse(r.stdout) : null;
  } catch {
    return null;
  }
}

export async function promote(db: BoardDb, repo: string, asked: string | undefined, gh: GitRunner = runGh, git: GitRunner = runGit): Promise<PromoteResult> {
  const work = db.repoWorkBranch(repo);
  const targets = promotionTargets(work, await guardedBranches(db, repo, gh));
  if (!work || !targets.length) return fail(409, "nothing to promote to: this project needs a work branch and another, protected, branch");
  const target = asked ?? (targets.length === 1 ? targets[0] : undefined);
  if (!target || !targets.includes(target)) return fail(400, `name the target branch: ${targets.join(", ")}`);
  if (work.startsWith("-") || target.startsWith("-")) return fail(400, "bad ref");

  for (const branch of [target, work]) {
    const f = await fetchBase(repo, branch, git);
    if (!f.ok) return fail(409, `cannot read origin/${branch}: ${f.error}`);
  }
  const count = async (range: string) => {
    const r = await git(["rev-list", "--count", range], repo);
    return r.ok ? Number(r.stdout.trim()) : null;
  };
  // A `direct` project merges into the local work branch and pushes nothing: the PR would miss those.
  // (No local branch: the count fails, and there is nothing unpushed.)
  if (await count(`refs/remotes/origin/${work}..refs/heads/${work}`)) return fail(409, `${work} has commits that are not pushed: push it, then try again`);
  const ahead = await count(`refs/remotes/origin/${target}..refs/remotes/origin/${work}`);
  if (ahead === null) return fail(409, `cannot compare ${work} with ${target}`);
  if (!ahead) return { ok: true, state: "nothing" };

  const merged = await listBetween(repo, "merged", work, target, gh);
  const open = await listBetween(repo, "open", work, target, gh);
  if (!merged || !open) return fail(502, "cannot read this repo's PRs on GitHub");
  const since = Date.parse(merged[0]?.mergedAt ?? "") || 0;
  const title = `Mise en prod : ${work} → ${target}`;
  const body = promotionBody(work, target, promotedCards(db, repo, work, since), (await boardApart(db, repo, git)) ? null : db.listPhases(repo));
  if (open[0]) {
    const edit = await editPrTitle(repo, open[0].number, title, gh, body);
    return edit.ok ? { ok: true, state: "updated", url: open[0].url, number: open[0].number } : fail(502, edit.error);
  }
  const pr = await createPr(repo, { branch: work, base: target, title, body }, gh);
  if (!pr.ok) return fail(502, pr.error);
  const n = Number(/\/pull\/(\d+)/.exec(pr.url ?? "")?.[1]) || null;
  return { ok: true, state: pr.existed ? "updated" : "opened", url: pr.url, number: n };
}

/** GET `?repo=` where the button can send (empty: no button); POST `{path, target?}`, the operator's tap. */
export async function handlePromoteRoute(pathname: string, req: Request, ctx: BoardContext, gh: GitRunner = runGh, git: GitRunner = runGit): Promise<Response | null> {
  if (pathname !== PROMOTE_ROUTE) return null;
  if (req.method !== "GET" && req.method !== "POST") return ctx.text("method not allowed", 405);
  if (req.method === "POST" && req.headers.get(PANE_HEADER)?.trim()) return ctx.text("preparing a promotion PR is the operator's gesture — an agent pane may not", 403);
  const denied = ctx.guard(req.method === "GET" ? "read" : "write");
  if (denied) return denied;
  if (req.method === "GET") {
    const repo = new URL(req.url).searchParams.get("repo");
    if (!repo) return ctx.text("repo required", 400);
    const work = ctx.db.repoWorkBranch(repo);
    return ctx.json({ workBranch: work, targets: work ? promotionTargets(work, await guardedBranches(ctx.db, repo, gh)) : [] });
  }
  const { path, target } = (((await req.json().catch(() => null)) ?? {}) as { path?: unknown; target?: unknown });
  if (typeof path !== "string" || !path.trim()) return ctx.text("path required", 400);
  if (target !== undefined && typeof target !== "string") return ctx.text("target must be a branch name", 400);
  const r = await promote(ctx.db, path.trim(), target, gh, git);
  ctx.audit.record({ action: "repo.promote", session: ctx.session, device: ctx.device, detail: { path: path.trim(), target, ok: r.ok } });
  return r.ok ? ctx.json(r) : ctx.json({ error: r.error }, r.status);
}
