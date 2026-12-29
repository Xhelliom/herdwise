// A private repository of its own for a board whose code is public (ADR 0096): propose it, create it with
// `gh`, read it back, add its remote. Sharing on that remote is `/api/repos/share`'s, with its own rules.
// Nothing here pushes, and nothing deletes a repository.

import { existsSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";

import { PANE_HEADER, type BoardContext } from "./board-routes.ts";
import { addRemote, ghApi, normalizeRemote, probeRemote, remoteAddresses, runGh, runGit, type GhApiFailure, type GitRunner } from "./git.ts";
import { freeRemoteName, keyOf, parseInvitation, remoteFor } from "./project-join.ts";

const ROUTE = "/api/repos/board-repo";

type Refusal = { ok: false; kind: GhApiFailure["kind"] | "taken" | "unfinished" | "not-private" | "busy" | "unreadable" | "error"; error: string; name?: string };
const no = (kind: Refusal["kind"], error: string, name?: string): Refusal => ({ ok: false, kind, error, ...(name ? { name } : {}) });

/** They end up in a path of GitHub's API. */
const OWNER = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/;
const NAME = /^(?!\.+$)(?!.*\.git$)[A-Za-z0-9._-]{1,100}$/i;
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

// The repository asked of GitHub for this clone, written BEFORE the creation: an answer that never came
// (timeout, restart) is picked up from it, and only a name noted here is ever used although it exists.
const NOTE = "herdwise.boardRepo";
const noted = async (repo: string): Promise<string | null> => (await runGit(["config", "--local", "--get", NOTE], repo)).stdout.trim() || null;

/** What the repository `slug` is on GitHub. */
async function read(repo: string, slug: string, gh: GitRunner): Promise<{ ok: true; visibility: string } | GhApiFailure> {
  const r = await ghApi(repo, `repos/${slug}`, {}, gh);
  return r.ok ? { ok: true, visibility: String((r.rows[0] as { visibility?: unknown } | undefined)?.visibility) } : r;
}

async function viewer(repo: string, gh: GitRunner): Promise<{ ok: true; login: string } | GhApiFailure> {
  const r = await ghApi(repo, "user", {}, gh);
  return r.ok ? { ok: true, login: (r.rows[0] as { login: string }).login } : r;
}

/** The code's own address: `origin`, or without one the first remote. */
async function codeUrl(repo: string): Promise<string | null> {
  const all = await remoteAddresses(repo);
  return (all.get("origin") ?? [...all.values()][0])?.[0] ?? null;
}

// ── the proposal: reads only ──

async function propose(ctx: BoardContext, repo: string, asked: { owner: string | null; name: string | null }, gh: GitRunner): Promise<Response> {
  const [me, orgs, url, note] = await Promise.all([viewer(repo, gh), ghApi(repo, "user/orgs?per_page=100", { list: true }, gh), codeUrl(repo), noted(repo)]);
  if (!me.ok) return ctx.json(me, 409);
  const owners = [me.login, ...(orgs.ok ? (orgs.rows as { login: string }[]).map((o) => o.login) : [])];
  const code = /([^/:]+)\/([^/]+?)(?:\.git)?\/*$/i.exec(url ?? "");
  const onGitHub = normalizeRemote(url)?.startsWith("github.com/");
  const owner = asked.owner ?? (onGitHub ? owners.find((o) => same(o, code![1]!)) : undefined) ?? me.login;
  const name = asked.name ?? `${(code?.[2] ?? basename(repo)).replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 90)}-board`;
  const [there, before] = await Promise.all([read(repo, `${owner}/${name}`, gh), note ? read(repo, note, gh) : null]);
  return ctx.json({
    ok: true,
    owners,
    owner,
    name,
    /** Null: GitHub could not say. */
    taken: there.ok ? true : there.kind === "not-found" ? false : null,
    // Created (or asked) here earlier: to be continued, not created again.
    unfinished: before && (before.ok || before.kind !== "not-found") ? note : null,
  });
}

// ── the creation ──

/** The clone's remote for `url`, added when it has none. */
async function attach(repo: string, url: string): Promise<{ ok: true; remote: string } | Refusal> {
  const known = await remoteFor(repo, url);
  const remote = known ?? (await freeRemoteName(repo));
  const added = known ? { ok: true as const } : await addRemote(repo, remote, url);
  return added.ok ? { ok: true, remote } : no("error", added.error);
}

/** Read it back: only a private repository gets a remote. */
async function connect(repo: string, slug: string, created: boolean, gh: GitRunner): Promise<{ ok: true; remote: string; name: string; created: boolean } | Refusal> {
  const seen = await read(repo, slug, gh);
  if (!seen.ok) return no(seen.kind, `${slug} was created, but GitHub did not confirm that it is private: nothing was sent. Try again: it will be picked up`, slug);
  if (seen.visibility !== "private") return no("not-private", `${slug} exists but is not private: nothing was sent and it is not connected. Make it private on GitHub, then try again`, slug);
  const url = /^https?:/i.test((await codeUrl(repo)) ?? "") ? `https://github.com/${slug}.git` : `git@github.com:${slug}.git`;
  const at = await attach(repo, url);
  return at.ok ? { ...at, name: slug, created } : { ...at, name: slug };
}

async function create(repo: string, owner: string, name: string, gh: GitRunner): Promise<Awaited<ReturnType<typeof connect>>> {
  const slug = `${owner}/${name}`;
  const before = await noted(repo);
  if (before) {
    const seen = await read(repo, before, gh);
    if (!seen.ok && seen.kind !== "not-found") return { ...seen, name: before };
    if (seen.ok) return same(before, slug) ? connect(repo, before, false, gh) : no("unfinished", `${before} was already created for this board: continue with it, or delete it on GitHub first`, before);
  }
  const me = await viewer(repo, gh);
  if (!me.ok) return me;
  const there = await read(repo, slug, gh);
  if (there.ok) return no("taken", `${slug} already exists: choose another name, or paste its address to use it`, slug);
  if (there.kind !== "not-found") return there;

  const kept = await runGit(["config", "--local", NOTE, slug], repo);
  if (!kept.ok) return no("error", "this clone's git configuration cannot be written: nothing was created");
  const made = await ghApi(repo, same(owner, me.login) ? "user/repos" : `orgs/${owner}/repos`, { method: "POST", fields: [`name=${name}`], typed: ["private=true"] }, gh);
  if (!made.ok) {
    // No clear answer: it may exist, so the note stays.
    if (made.kind === "timeout" || made.kind === "offline") return no(made.kind, `GitHub did not confirm the creation of ${slug}: try again, it will be picked up if it was made`, slug);
    await runGit(["config", "--local", "--unset-all", NOTE], repo);
    if (made.kind === "no-right" || made.kind === "not-found") return no("no-right", `this machine's GitHub account may not create a repository for ${owner}`);
    return made.kind === "refused" ? no("refused", `GitHub refused to create ${slug}: the name may be taken, or the organization forbids it`) : made;
  }
  return connect(repo, slug, true, gh);
}

/** The operator's own repository, by its address: read once, then added. Who can see it is asked by the share itself. */
async function use(repo: string, address: string, probe: typeof probeRemote): Promise<{ ok: true; remote: string } | Refusal> {
  if (!(await remoteFor(repo, address))) {
    const seen = await probe(address, repo);
    if (!seen.ok) return no("unreadable", seen.error);
  }
  return attach(repo, address);
}

// ── the route ──

const busy = new Set<string>();

/** GET `?repo=&owner?=&name?=` proposes; POST `{repo, owner, name}` creates, `{repo, address}` connects one that exists. The writes are the operator's. */
export async function handleBoardRepoRoute(pathname: string, req: Request, ctx: BoardContext, gh: GitRunner = runGh, probe = probeRemote): Promise<Response | null> {
  if (pathname !== ROUTE) return null;
  const reads = req.method === "GET";
  if (!reads && req.method !== "POST") return ctx.text("method not allowed", 405);
  if (!reads && req.headers.get(PANE_HEADER)?.trim()) return ctx.text("where the board goes is the operator's to decide — an agent pane may not create or connect a repository", 403);
  const denied = ctx.guard(reads ? "read" : "write");
  if (denied) return denied;
  const raw: unknown = reads ? Object.fromEntries(new URL(req.url).searchParams) : await req.json().catch(() => null);
  const { repo, owner, name, address } = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof repo !== "string" || !isAbsolute(repo) || !existsSync(join(repo, ".git"))) return ctx.text("repo must be the root of a repository", 400);

  const valid = (v: unknown, re: RegExp): v is string => typeof v === "string" && re.test(v);
  if (address === undefined && !((reads && owner === undefined) || valid(owner, OWNER))) return ctx.text("owner must be a GitHub account or organization", 400);
  if (address === undefined && !((reads && name === undefined) || valid(name, NAME))) return ctx.text("name must be a repository name: letters, digits, “-”, “_” and “.”", 400);
  if (reads) return propose(ctx, repo, { owner: (owner as string) ?? null, name: (name as string) ?? null }, gh);

  const inv = address === undefined ? null : parseInvitation(typeof address === "string" ? address : "");
  if (inv && "error" in inv) return ctx.json({ ok: false, kind: "address", error: inv.error }, 400);
  // One at a time: two creations would make two repositories.
  if (busy.has(repo)) return ctx.json(no("busy", "a repository is already being set up for this board: wait for it"), 409);
  busy.add(repo);
  try {
    const r = inv ? await use(repo, inv.board, probe) : await create(repo, owner as string, name as string, gh);
    const detail = { path: repo, repo: inv ? keyOf(inv.board) : `github.com/${owner as string}/${name as string}`, outcome: r.ok ? ("created" in r && r.created ? "created" : "connected") : r.kind };
    ctx.audit.record({ action: "repo.board-repo", session: ctx.session, device: ctx.device, detail });
    return ctx.json(r, r.ok ? 200 : 409);
  } finally {
    busy.delete(repo);
  }
}
