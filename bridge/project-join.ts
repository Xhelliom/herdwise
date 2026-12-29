// Joining a shared project, in git mode (ADR 0093): paste an address or an invitation, look at what it
// is, accept. The bridge then clones the code, lists the project, backs the board up and connects the
// shared one. Nothing starts: no agent, no command of the repository, no dependency install.
//
// The job is kept in memory only. What is done is read back from the disk and the board, so accepting
// again after a failure, or a restart of the bridge, picks up without doing it twice.

import { existsSync, type Dirent } from "node:fs";
import { mkdir, mkdtemp, readdir, realpath, rename, rm, rmdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

import { writeSafetyBackup } from "./backup.ts";
import { PANE_HEADER, type BoardContext } from "./board-routes.ts";
import { addRemote, cloneRepo, gitIdentity, joinFailure, normalizeRemote, probeRemote, remoteAddresses, removeRemote, withoutSecrets, type JoinFailure } from "./git.ts";
import { HISTORY_REFUSAL, isHistoryChoice, journalMoves, type HistoryChoice } from "./journal-move.ts";
import { activateShare } from "./journal-sync.ts";
import { PUBLIC_REFUSAL, visibilityProbe } from "./remote-visibility.ts";
import { listRepos, repoRootOf, scanRootsFor } from "./repos.ts";

// ── the invitation ──

/** The code's address and the board's: the same one unless the board has its own repository. */
export interface Invitation {
  code: string;
  board: string;
}

/** The line Herdwise reads in an invitation message. No secret: the right to enter is the git host's. */
export const joinLine = (code: string, board: string): string => `Herdwise-Join: code=${code}${board === code ? "" : ` board=${board}`}`;

const HOST = /^(?:[a-z0-9][a-z0-9.-]*|\[[0-9a-f:.]+\])$/i;
const USER = /^[a-z0-9_][a-z0-9_.-]*$/i;

/** One address for the same repository whatever its protocol; `host:/path` too, which `normalizeRemote` leaves out. */
export const keyOf = (url: string): string | null => normalizeRemote(url.replace(/^([^/:]+@[^/:]+):\/+/, "$1:"));

/** Why an address is refused, or null. The sentence never repeats it: it may hold a password. */
function addressRefusal(url: string): string | null {
  const wrong = "not a repository address: use https://host/path, ssh://git@host/path or git@host:path";
  if (url.length > 2_000 || /[\s\p{Cc}]/u.test(url) || url.startsWith("-") || url.includes("::")) return wrong;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    const scp = /^([^@/:]+)@([^/:]+):(.+)$/.exec(url);
    return scp && USER.test(scp[1]!) && HOST.test(scp[2]!) && !scp[3]!.startsWith("-") && keyOf(url) ? null : wrong;
  }
  let u: URL;
  let path: string;
  try {
    u = new URL(url);
    path = decodeURIComponent(u.pathname);
  } catch {
    return wrong;
  }
  if (u.protocol !== "https:" && u.protocol !== "ssh:") return wrong;
  if (u.password || (u.protocol === "https:" && u.username) || u.search || u.hash)
    return "this address carries credentials or parameters: remove them — access comes from this machine's own git account";
  return HOST.test(u.hostname) && (!u.username || USER.test(u.username)) && !/\p{Cc}/u.test(path) && keyOf(url) ? null : wrong;
}

/** Read what was pasted: an address alone, or a message holding one `Herdwise-Join:` line. Pure. */
export function parseInvitation(text: string): Invitation | { error: string } {
  const none = { error: "no invitation here: paste the repository's address, or the whole message with its “Herdwise-Join:” line" };
  if (text.length > 20_000) return none;
  const lines = [...text.matchAll(/^[\s>*`]*herdwise-join:[ \t]*(.+)$/gim)].map((m) => m[1]!.replace(/[\s*`]+$/, ""));
  if (lines.length > 1) return { error: "several “Herdwise-Join:” lines: paste one invitation at a time" };
  let code: string | undefined;
  let board: string | undefined;
  if (lines.length === 0) {
    code = text.trim();
    if (!code || /\s/.test(code)) return none;
  } else {
    for (const part of lines[0]!.split(/\s+/)) {
      const [, key, value] = /^(code|board)=(.+)$/i.exec(part) ?? [];
      if (!key) continue; // a later version's field
      if (key.toLowerCase() === "code" ? code : board) return { error: "this invitation names two addresses for one thing: ask for it again" };
      if (key.toLowerCase() === "code") code = value;
      else board = value;
    }
    if (!code) return none;
  }
  board ??= code;
  const refused = addressRefusal(code) ?? addressRefusal(board);
  return refused ? { error: refused } : { code, board };
}

// ── what is already here ──

const roots = (ctx: BoardContext): string[] => {
  const known = scanRootsFor(ctx.cfg.boardRepoRoots, homedir(), existsSync);
  return known.length > 0 ? known : [join(homedir(), "git")];
};

/** Whether `path` is a repository's root whose `origin` (or, without one, any remote) is `key`. */
async function isCloneOf(path: string, key: string): Promise<boolean> {
  if (!existsSync(join(path, ".git"))) return false;
  const all = await remoteAddresses(path);
  const urls = all.has("origin") ? all.get("origin")!.slice(0, 1) : [...all.values()].flat();
  return urls.some((u) => keyOf(u) === key);
}

/** The clone of `url` this machine has: at `asked`, or the first of the known repositories, the most used first. */
async function findClone(ctx: BoardContext, url: string, asked?: string): Promise<string | null> {
  const key = keyOf(url)!;
  if (asked && (await isCloneOf(asked, key))) return (await repoRootOf(asked)) ?? asked;
  for (const { path } of await listRepos(ctx.db, ctx.engine.current(), roots(ctx))) if (await isCloneOf(path, key)) return path;
  return null;
}

/** The clone's remote that reads from AND pushes to `url` only. */
export async function remoteFor(repo: string, url: string): Promise<string | null> {
  const all = [...(await remoteAddresses(repo))].filter(([, urls]) => urls.every((u) => keyOf(u) === keyOf(url)));
  return (all.find(([name]) => name === "origin") ?? all[0])?.[0] ?? null;
}

export async function freeRemoteName(repo: string): Promise<string> {
  const taken = await remoteAddresses(repo);
  for (let n = 1; ; n++) if (!taken.has(n === 1 ? "board" : `board-${n}`)) return n === 1 ? "board" : `board-${n}`;
}

/** What sharing this clone's board on `url` means: already so, or leaving another remote (ADR 0092). */
async function shareState(ctx: BoardContext, repo: string, url: string): Promise<{ shared: boolean; needsHistory: boolean; sharedOn: string | null }> {
  const share = ctx.db.repoShare(repo);
  const remote = await remoteFor(repo, url);
  const shared = share !== null && share === remote;
  const needsHistory = !shared && (await journalMoves(repo, remote ?? (await freeRemoteName(repo)), share));
  const on = share ? (await remoteAddresses(repo)).get(share)?.[0] : null;
  return { shared, needsHistory, sharedOn: on ? keyOf(on) : null };
}

// ── the folder ──

/** Something is there, or the board already keeps a project under that path: its cards and its sharing would become this one's. */
async function folderTaken(ctx: BoardContext, path: string): Promise<boolean> {
  if (ctx.db.repoShare(path) || ctx.db.listedRepos().includes(path) || ctx.db.cardedRepos().some((r) => r.path === path)) return true;
  const inside: Dirent[] | null | "file" = await readdir(path, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? null : "file"));
  return inside !== null && (inside === "file" || inside.length > 0);
}

/** `path` with its symlinks resolved, as far as it exists. */
async function real(path: string): Promise<string> {
  const parent = dirname(path);
  return (await realpath(path).catch(() => null)) ?? (parent === path ? path : join(await real(parent), basename(path)));
}

async function underKnownRoot(ctx: BoardContext, path: string): Promise<boolean> {
  const at = await real(path);
  for (const root of scanRootsFor(ctx.cfg.boardRepoRoots, homedir(), existsSync)) {
    const rel = relative(await real(root), at);
    if (rel && !rel.startsWith("..") && !isAbsolute(rel)) return true;
  }
  return false;
}

async function proposedFolder(ctx: BoardContext, url: string): Promise<{ path: string; known: boolean }> {
  const name = keyNameOf(url);
  for (let n = 1; ; n++) {
    const path = join(roots(ctx)[0]!, n === 1 ? name : `${name}-${n}`);
    if (!(await folderTaken(ctx, path))) return { path, known: await underKnownRoot(ctx, path) };
  }
}
const keyNameOf = (url: string): string => {
  const last = url.replace(/\/+$/, "").replace(/\.git$/i, "").split(/[/:]/).pop()!;
  return last.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^[.-]+/, "") || "project";
};

const TAKEN = { kind: "folder-taken", error: "this folder already holds something, or another project of the board: choose another one — nothing was written in it" };

/** Clone beside the target, then move it there whole: a failure leaves nothing, and a folder that filled up meanwhile is left alone. */
async function cloneInto(url: string, path: string, signal: AbortSignal): Promise<{ ok: true } | { ok: false; kind: string; error: string }> {
  const parent = dirname(path);
  const made = await mkdir(parent, { recursive: true });
  let tmp: string | null = null;
  let ok = false;
  try {
    // shortcut: a bridge killed outright mid-clone leaves this hidden folder; sweep them at start if it is ever seen.
    tmp = await mkdtemp(join(parent, ".herdwise-join-"));
    const cloned = await cloneRepo(url, join(tmp, "clone"), signal);
    if (signal.aborted) return { ok: false, kind: "cancelled", error: "cancelled — nothing was kept" };
    if (!cloned.ok) return cloned;
    try {
      await rmdir(path).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== "ENOENT") throw e;
      });
      await rename(join(tmp, "clone"), path);
    } catch {
      return { ok: false, ...TAKEN };
    }
    ok = true;
    return { ok: true };
  } finally {
    if (tmp) await rm(tmp, { recursive: true, force: true, maxRetries: 5 });
    // The parents created for it, while they are empty.
    if (!ok && made) for (let dir = parent; dir.startsWith(made); dir = dirname(dir)) if (!(await rmdir(dir).then(() => true, () => false))) break;
  }
}

// ── the job ──

export interface JoinStep {
  id: "clone" | "project" | "backup" | "board";
  state: "pending" | "running" | "done" | "failed";
  /** A failure's cause, for the app to word: see SKILL.md. */
  kind?: string;
  /** The same as a sentence. On a `done` board: shared, but this machine's first send did not go through. */
  reason?: string;
}

/** What was accepted. Posted again as is, it picks the job up. */
interface JoinRequest {
  invitation: string;
  path?: string;
  confirmFolder?: boolean;
  share: boolean;
  acceptPublic?: boolean;
  history?: HistoryChoice;
}

export interface JoinJob {
  state: "running" | "done" | "failed";
  code: string;
  board: string;
  path: string;
  request: JoinRequest;
  steps: JoinStep[];
}

let job: JoinJob | null = null;
let stop: AbortController | null = null;
/** The last join's backup, good for a second try while the board has not been written since. */
let saved: { db: BoardContext["db"]; writes: number; path: string } | null = null;

class StepFailed extends Error {
  constructor(readonly kind: string, message: string) {
    super(message);
  }
}
const must = <T extends { ok: true }>(r: T | { ok: false; kind: string; error: string }): T => {
  if (r.ok) return r as T;
  throw new StepFailed(r.kind, r.error);
};

async function run(j: JoinJob, clone: string | null, ctx: BoardContext, signal: AbortSignal): Promise<void> {
  const step = (id: JoinStep["id"]) => j.steps.find((s) => s.id === id)!;
  let at = step("clone");
  const begin = (id: JoinStep["id"]) => void ((at = step(id)).state = "running");
  const { db } = ctx;
  try {
    begin("clone");
    if (!clone) {
      must(await cloneInto(j.code, j.path, signal));
      j.path = (await repoRootOf(j.path)) ?? j.path;
    }
    at.state = "done";

    begin("project");
    if (!db.listedRepos().includes(j.path)) db.setRepoListed(j.path, true);
    if (db.hiddenRepos().has(j.path)) db.setRepoHidden(j.path, false);
    at.state = "done";

    if (j.request.share) await connect(j, ctx, begin, step);
    j.state = "done";
  } catch (err) {
    Object.assign(at, { state: "failed", kind: err instanceof StepFailed ? err.kind : "error", reason: withoutSecrets((err as Error).message) });
    j.state = "failed";
  }
  ctx.audit.record({ action: "project.join.end", session: ctx.session, device: ctx.device, detail: { code: keyOf(j.code), path: j.path, state: j.state, ...(j.state === "failed" ? { step: at.id, kind: at.kind } : {}) } });
}

/** The last two steps: the backup is `activate`'s own, taken once the board is known to be there. */
async function connect(j: JoinJob, ctx: BoardContext, begin: (id: JoinStep["id"]) => void, step: (id: JoinStep["id"]) => JoinStep): Promise<void> {
  const { db } = ctx;
  begin("board");
  const known = await remoteFor(j.path, j.board);
  if (known && db.repoShare(j.path) === known) {
    step("backup").state = step("board").state = "done";
    return;
  }
  const seen = must<{ ok: true; board: boolean }>(await probeRemote(known ?? j.board, j.path, known !== null));
  // Joining connects to a board that exists; creating one is the project settings' gesture.
  if (!seen.board) throw new StepFailed("no-board", "there is no shared board at this address — add the project without sharing, or ask whoever invited you to share it");
  const remote = known ?? (await freeRemoteName(j.path));
  if (!known) must(await addRemote(j.path, remote, j.board));
  try {
    step("board").state = "pending";
    begin("backup");
    const r = await activateShare(
      j.path,
      remote,
      async () => {
        if (!(saved?.db === db && saved.writes === db.writes() && existsSync(saved.path))) {
          const path = await writeSafetyBackup(db, ctx.cfg.stateDir, Date.now(), true);
          saved = { db, writes: db.writes(), path };
        }
        step("backup").state = "done";
        begin("board");
        return saved.path;
      },
      j.request.history,
    );
    if (!r.ok) {
      if (r.kind) throw new StepFailed(r.kind, r.error);
      const why = joinFailure(r.error);
      throw new StepFailed(why.kind, why.error);
    }
    step("board").state = "done";
    if (r.error) Object.assign(step("board"), { kind: "not-sent", reason: withoutSecrets(r.error) });
  } finally {
    if (!known && db.repoShare(j.path) !== remote) await removeRemote(j.path, remote);
  }
}

// ── the routes ──

const JOIN_ROUTE = "/api/projects/join";
const CHECK_ROUTE = "/api/projects/join/check";

const access = (r: Awaited<ReturnType<typeof probeRemote>>) =>
  r.ok ? { state: "yes" as const } : { state: r.kind === "refused" ? ("no" as const) : ("unknown" as const), kind: r.kind satisfies JoinFailure["kind"], reason: r.error };

/** What the screen shows before anything is accepted. Reads only. `access` is the right to read; pushing is only known by trying. */
async function check(inv: Invitation, ctx: BoardContext): Promise<Response> {
  const clone = await findClone(ctx, inv.code);
  const separate = keyOf(inv.board) !== keyOf(inv.code);
  // An existing clone answers through its own remote: it may use ssh where the invitation says https.
  const ask = async (url: string) => {
    const remote = clone ? await remoteFor(clone, url) : null;
    return remote ? probeRemote(remote, clone!, true) : probeRemote(url, homedir());
  };
  const [code, board, codeSeen, boardSeen, identity, folder, share] = await Promise.all([
    ask(inv.code),
    separate ? ask(inv.board) : null,
    visibilityProbe.address(inv.code, homedir()),
    separate ? visibilityProbe.address(inv.board, homedir()) : null,
    gitIdentity(clone ?? homedir()),
    clone ? null : proposedFolder(ctx, inv.code),
    clone ? shareState(ctx, clone, inv.board) : null,
  ]);
  const at = board ?? code;
  return ctx.json({
    ok: true,
    code: { address: inv.code, access: access(code), visibility: codeSeen },
    board: { address: inv.board, separate, access: access(at), found: at.ok ? at.board : null, visibility: boardSeen ?? codeSeen },
    clone: clone ? { path: clone, ...share } : null,
    folder,
    identity,
  });
}

/** Accept: everything that needs an answer is refused here, before the first write. */
async function accept(inv: Invitation, body: Record<string, unknown>, ctx: BoardContext): Promise<Response> {
  const no = (kind: string, error: string, status = 409) => ctx.json({ ok: false, kind, error }, status);
  const busy = () => (job?.state === "running" ? no("busy", "a project is already being joined — wait for it, or cancel it") : null);
  const { path: asked, history } = body;
  if (history !== undefined && !isHistoryChoice(history)) return ctx.text('history must be "now" or "all"', 400);
  if (asked !== undefined && (typeof asked !== "string" || !isAbsolute(asked) || /\p{Cc}/u.test(asked))) return ctx.text("path must be an absolute path", 400);
  const already = busy();
  if (already) return already;
  const share = body.share !== false;
  const wanted = asked === undefined ? undefined : resolve(asked);
  const clone = await findClone(ctx, inv.code, wanted);
  if (!clone) {
    if (!wanted) return ctx.text("path required: the folder to clone into", 400);
    if (await folderTaken(ctx, wanted)) return no(TAKEN.kind, TAKEN.error);
    if (body.confirmFolder !== true && !(await underKnownRoot(ctx, wanted)))
      return no("folder-unconfirmed", "this folder is outside the places where this machine keeps its projects: confirm it (confirmFolder), or choose another one");
  }
  const now = share && clone ? await shareState(ctx, clone, inv.board) : null;
  if (now?.needsHistory && !history) return no("history", HISTORY_REFUSAL);
  if (share && !now?.shared && body.acceptPublic !== true && (await visibilityProbe.address(inv.board, homedir())) === "public") return no("public", PUBLIC_REFUSAL);
  // Asked again: another request may have started while this one was looking.
  const raced = busy();
  if (raced) return raced;
  stop = new AbortController();
  job = {
    state: "running",
    code: inv.code,
    board: inv.board,
    path: clone ?? wanted!,
    request: {
      invitation: joinLine(inv.code, inv.board),
      path: clone ?? wanted!,
      share,
      ...(body.confirmFolder === true ? { confirmFolder: true } : {}),
      ...(body.acceptPublic === true ? { acceptPublic: true } : {}),
      ...(history ? { history } : {}),
    },
    steps: (share ? (["clone", "project", "backup", "board"] as const) : (["clone", "project"] as const)).map((id) => ({ id, state: "pending" })),
  };
  // The addresses as host/path: no user name, no protocol.
  ctx.audit.record({ action: "project.join", session: ctx.session, device: ctx.device, detail: { code: keyOf(inv.code), board: keyOf(inv.board), path: job.path, share, history } });
  void run(job, clone, ctx, stop.signal);
  return ctx.json({ ok: true, job }, 202);
}

/**
 * The operator's gesture from end to end, the preview included (it reaches the network with this
 * machine's git account): refused to an agent pane on every method.
 */
export async function handleProjectJoinRoute(pathname: string, req: Request, ctx: BoardContext): Promise<Response | null> {
  if (pathname !== JOIN_ROUTE && pathname !== CHECK_ROUTE) return null;
  if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("joining a project is the operator's gesture — an agent pane may not", 403);
  const reads = pathname === JOIN_ROUTE && req.method === "GET";
  const denied = ctx.guard(reads ? "read" : "write");
  if (denied) return denied;
  if (reads) return ctx.json({ ok: true, job });
  if (pathname === JOIN_ROUTE && req.method === "DELETE") {
    // Only the clone can be stopped: what follows is short, and half a board is not a state to leave.
    if (job?.state !== "running" || job.steps[0]!.state !== "running") return ctx.json({ ok: false, kind: "nothing-to-cancel", error: "nothing left to cancel" }, 409);
    stop!.abort();
    return ctx.json({ ok: true });
  }
  if (req.method !== "POST") return ctx.text("method not allowed", 405);
  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const inv = parseInvitation(typeof body.invitation === "string" ? body.invitation : "");
  if ("error" in inv) return ctx.json({ ok: false, kind: "invitation", error: inv.error }, 400);
  return pathname === CHECK_ROUTE ? check(inv, ctx) : accept(inv, body, ctx);
}
