import { mkdir, readdir, stat, unlink, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";

import type { Card } from "./db.ts";
import { sanitizeName } from "./deliverables.ts";

/** Most bytes one upload may weigh. server.ts's runtime body cap sits just above it. */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const IMAGE_EXT: Record<string, string[]> = {
  "image/png": [".png"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/webp": [".webp"],
  "image/gif": [".gif"],
};

/**
 * The saved name: a unique part the server makes, then the original name cleaned, so the agent knows
 * what it reads. No space either: the path stands bare in a message. Accents lose their mark, not
 * their letter.
 */
export function uploadName(paneId: string, file: File): string {
  const unique = `${paneId.replace(/[^A-Za-z0-9_-]/g, "_")}-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
  let name = sanitizeName(file.name.normalize("NFD").replace(/\p{M}/gu, ""))?.replace(/ /g, "_") ?? "";
  // An agent opens an image by its extension.
  const exts = IMAGE_EXT[file.type];
  if (exts && !exts.includes(extname(name).toLowerCase())) name = (name || "image") + exts[0];
  return name ? `${unique}-${name}` : unique;
}

/** Write an upload, owner-only and never executable, and return its name. */
export async function saveUpload(dir: string, paneId: string, file: File): Promise<string> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const name = uploadName(paneId, file);
  await writeFile(join(dir, name), new Uint8Array(await file.arrayBuffer()), { mode: 0o600, flag: "wx" });
  return name;
}

/** Whether a card still to be worked on names this file, in any of its texts: started days later, it must find it. */
export function citedByOpenCard(cards: Card[]): (name: string) => boolean {
  const texts = JSON.stringify(cards.filter((c) => c.status !== "done" && c.status !== "archived"));
  return (name) => texts.includes(name);
}

// Uploaded files (server.ts uploadPane → `<stateDir>/uploads/`) are referenced by path in a
// message and then never needed again, so nothing deletes them. This sweep prunes anything older
// than the TTL that no open card cites. The decision — which names are stale — is a pure, tested function; the runner that
// stats the dir and unlinks takes an injectable fs surface so it too can be exercised without disk.

/** Uploads older than this are swept (Herdr already read them by path; they're single-use). */
export const UPLOAD_TTL_MS = 48 * 60 * 60 * 1000; // 48 h
/** How often the runner re-sweeps after the startup pass. */
export const SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 h

/** Names whose mtime is older than `ttlMs` before `now`. Pure — the whole decision, unit-tested. */
export function filesToPrune(
  entries: { name: string; mtimeMs: number }[],
  now: number,
  ttlMs: number,
): string[] {
  return entries.filter((e) => now - e.mtimeMs > ttlMs).map((e) => e.name);
}

/** The slice of node:fs the sweep needs — injectable so the runner is testable with a fake. */
export interface UploadFs {
  readdir(dir: string): Promise<string[]>;
  stat(path: string): Promise<{ mtimeMs: number }>;
  unlink(path: string): Promise<void>;
}

const realFs: UploadFs = { readdir, stat: (p) => stat(p), unlink };

/**
 * Stat `dir`, prune every file past the TTL, and return the names actually removed. Best-effort
 * throughout: a missing uploads dir (nothing uploaded yet) is not an error, and a file that vanishes
 * between readdir and stat/unlink (or a stat/unlink that fails) is skipped rather than aborting the
 * sweep. `keep` spares a file past the TTL. `now` and `fs` are injected for tests.
 */
export async function sweepUploads(
  dir: string,
  ttlMs: number = UPLOAD_TTL_MS,
  now: number = Date.now(),
  fs: UploadFs = realFs,
  keep: (name: string) => boolean = () => false,
): Promise<string[]> {
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return []; // uploads dir doesn't exist yet — nothing to sweep
  }
  const entries: { name: string; mtimeMs: number }[] = [];
  for (const name of names) {
    try {
      const s = await fs.stat(join(dir, name));
      entries.push({ name, mtimeMs: s.mtimeMs });
    } catch {
      /* vanished between readdir and stat — skip */
    }
  }
  const removed: string[] = [];
  for (const name of filesToPrune(entries, now, ttlMs)) {
    if (keep(name)) continue;
    try {
      await fs.unlink(join(dir, name));
      removed.push(name);
    } catch {
      /* already gone / unlink failed — skip */
    }
  }
  return removed;
}
