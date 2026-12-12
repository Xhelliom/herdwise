import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { extname, join } from "node:path";

import type { BoardContext } from "./board-routes.ts";
import { MAX_DELIVERABLE_BYTES, resolveDeliverable, serveDeliverable, servedAs } from "./deliverables.ts";
import { knownRepoRoot } from "./docs.ts";
import { repoPathOf } from "./paths.ts";
import { listRepos, scanRootsFor } from "./repos.ts";

// The images of a discussion, a card's thread or a project's: `<stateDir>/thread-images/<repo>/<sha256>.<ext>`.
// Not `uploads/` (swept after 48 h): a thread is read again later. Named by content, so the same image is
// kept once and a name never changes what it holds. The deliverables' rules: raster only, by extension.
//
// A message carries `![caption](/api/project/images/<name>)` WITHOUT the repo: its path is this machine's
// own, and the message travels to colleagues (ADR 0048). Whoever reads adds `?repo=`.

const ROUTE = "/api/project/images";
const NAME = /^[0-9a-f]{64}\.(?:png|jpg|gif|webp)$/;
const IN_TEXT = /!\[[^\]\n]*\]\(\/api\/project\/images\/([0-9a-f]{64}\.(?:png|jpg|gif|webp))\)/g;

/** The images a message carries, by name. Pure. */
export const threadImagesIn = (text: string): string[] => [...text.matchAll(IN_TEXT)].map((m) => m[1]!);

/** A repo's folder, keyed like its threads: by the path the board files it under. */
const dirOf = (stateDir: string, repo: string): string =>
  join(stateDir, "thread-images", createHash("sha256").update(repo).digest("hex").slice(0, 16));

/** Where `name` is on this machine, or null when it is not here. */
export function threadImageFile(stateDir: string, repo: string, name: string): string | null {
  const file = join(dirOf(stateDir, repo), name);
  return NAME.test(name) && existsSync(file) ? file : null;
}

export const threadImageFiles = (stateDir: string, repo: string | null | undefined, names: string[] = []): string[] =>
  repo ? names.flatMap((n) => threadImageFile(stateDir, repo, n) ?? []) : [];

type Ctx = Pick<BoardContext, "db" | "engine" | "cfg" | "guard" | "json" | "text" | "audit" | "session" | "device">;

/** `POST /api/project/images?repo=&name=` (the bytes as the body) and `GET /api/project/images/<name>?repo=`. */
export async function handleThreadImageRoute(pathname: string, req: Request, ctx: Ctx): Promise<Response | null> {
  if (pathname !== ROUTE && !pathname.startsWith(`${ROUTE}/`)) return null;
  const name = pathname === ROUTE ? null : pathname.slice(ROUTE.length + 1);
  if (req.method !== (name === null ? "POST" : "GET")) return ctx.text("method not allowed", 405);
  const denied = ctx.guard(name === null ? "write" : "read");
  if (denied) return denied;
  const q = new URL(req.url).searchParams;
  const repo = repoPathOf(q.get("repo"));
  if (!repo) return ctx.text("repo must be an absolute path", 400);
  const dir = dirOf(ctx.cfg.stateDir, repo);

  if (name !== null) {
    // An unknown repo has no folder: it never got past the POST below.
    const full = NAME.test(name) ? await resolveDeliverable(dir, name) : null;
    return full ? serveDeliverable(full, name, req.headers.get("if-none-match")) : ctx.text("not found", 404);
  }

  const sent = q.get("name") ?? "";
  if (servedAs(sent).kind !== "image") return ctx.text("not an image: png, jpg, jpeg, gif or webp only", 415);
  const known = await listRepos(ctx.db, ctx.engine.current(), scanRootsFor(ctx.cfg.boardRepoRoots, homedir(), existsSync));
  if (!(await knownRepoRoot(repo, known.map((r) => r.path)))) return ctx.text("unknown repository: not one of the board's projects", 403);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_DELIVERABLE_BYTES) return ctx.text("too large (25 MB max)", 413);
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.byteLength > MAX_DELIVERABLE_BYTES) return ctx.text("too large (25 MB max)", 413);
  if (bytes.byteLength === 0) return ctx.text("empty body — send the file with --data-binary @file", 400);
  const ext = extname(sent).toLowerCase().replace("jpeg", "jpg");
  const saved = `${createHash("sha256").update(bytes).digest("hex")}${ext}`;
  if (!existsSync(join(dir, saved))) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    // Renamed into place: a write cut short must not sit for ever under a name that vouches for its content.
    const tmp = join(dir, `.${randomUUID()}`);
    await writeFile(tmp, bytes, { mode: 0o600 });
    await rename(tmp, join(dir, saved));
  }
  ctx.audit.record({ action: "thread.image", session: ctx.session, device: ctx.device, detail: { repo, name: saved, size: bytes.byteLength } });
  return ctx.json({ ok: true, url: `${ROUTE}/${saved}`, name: saved, size: bytes.byteLength }, 201);
}
