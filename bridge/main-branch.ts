/**
 * « Protect the main branch » (ADR 0083): one box per repo, on top of merge-policy.ts's list. The
 * name is GitHub's (`default_branch`), never the clone's `origin/HEAD`, and read when asked: nothing
 * is cached, so an unreadable name is said, not guessed.
 */
import { PANE_HEADER, type BoardContext } from "./board-routes.ts";
import type { BoardDb } from "./db.ts";
import { runGh, type GitRunner } from "./git.ts";
import { UNKNOWN_MAIN } from "./merge-policy.ts";

const ROUTE = "/api/repos/main-branch";

async function ghJson(repo: string, args: string[], gh: GitRunner): Promise<unknown> {
  try {
    const r = await gh(args, repo);
    return r.ok ? (JSON.parse(r.stdout) as unknown) : null;
  } catch {
    return null;
  }
}

export async function githubMainBranch(repo: string, gh: GitRunner = runGh): Promise<string | null> {
  const v = (await ghJson(repo, ["repo", "view", "--json", "defaultBranchRef"], gh)) as { defaultBranchRef?: { name?: unknown } } | null;
  const name = v?.defaultBranchRef?.name;
  return typeof name === "string" && name ? name : null;
}

/** Whether GitHub itself stops a push there (classic protection or a ruleset); null when it did not say. */
async function githubProtects(repo: string, branch: string, gh: GitRunner): Promise<boolean | null> {
  const at = encodeURIComponent(branch);
  const [classic, rules] = await Promise.all([
    ghJson(repo, ["api", `repos/{owner}/{repo}/branches/${at}`], gh),
    ghJson(repo, ["api", `repos/{owner}/{repo}/rules/branches/${at}`], gh),
  ]);
  if ((classic as { protected?: unknown } | null)?.protected === true) return true;
  if (Array.isArray(rules) && rules.some((r: { type?: unknown }) => r?.type === "pull_request" || r?.type === "update")) return true;
  return classic && rules ? false : null;
}

/** What `protectedRefusal()` is given: the operator's list, plus the main branch when its box is ticked. */
export async function guardedBranches(db: BoardDb, repo: string | null | undefined, gh: GitRunner = runGh): Promise<string[]> {
  const list = db.repoProtectedBranches(repo);
  if (!repo || !db.repoProtectMain(repo)) return list;
  return [...list, (await githubMainBranch(repo, gh)) ?? UNKNOWN_MAIN];
}

/** GET `?repo=` what the box shows; POST `{path, protect}`, the operator's alone. */
export async function handleMainBranchRoute(pathname: string, req: Request, ctx: BoardContext, gh: GitRunner = runGh): Promise<Response | null> {
  if (pathname !== ROUTE) return null;
  if (req.method !== "GET" && req.method !== "POST") return ctx.text("method not allowed", 405);
  if (req.method === "POST" && req.headers.get(PANE_HEADER)?.trim()) return ctx.text("protecting the main branch is the operator's setting — an agent pane may not change it", 403);
  const denied = ctx.guard(req.method === "GET" ? "read" : "write");
  if (denied) return denied;
  const body = req.method === "POST" ? (((await req.json().catch(() => null)) ?? {}) as { path?: unknown; protect?: unknown }) : null;
  const path = body ? body.path : new URL(req.url).searchParams.get("repo");
  const repo = typeof path === "string" ? path.trim() : "";
  if (!repo) return ctx.text(body ? "path required" : "repo required", 400);
  if (body && typeof body.protect !== "boolean") return ctx.text("protect must be true or false", 400);
  const main = await githubMainBranch(repo, gh);
  if (body) {
    const protect = body.protect as boolean;
    ctx.db.setRepoProtectMain(repo, protect);
    // Unticked means unprotected, even when the name was also typed in the list.
    if (!protect && main) ctx.db.setRepoProtectedBranches(repo, ctx.db.repoProtectedBranches(repo).filter((b) => b !== main));
    ctx.audit.record({ action: "repo.merge_policy", session: ctx.session, device: ctx.device, detail: { path: repo, protectMain: protect } });
  }
  const choice = ctx.db.repoProtectMain(repo);
  const protectedBranches = ctx.db.repoProtectedBranches(repo);
  return ctx.json({
    main,
    choice,
    protect: choice === true || (!!main && protectedBranches.includes(main)),
    githubProtected: main ? await githubProtects(repo, main, gh) : null,
    protectedBranches,
  });
}
