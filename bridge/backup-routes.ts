// The operator's backup screen over HTTP (format: backup.ts). Both directions go through ONE temporary file
// in `backups/` — outside the backup's walk, 0600, `.part`:
//   - download: the backup is written there whole, then served as a file. Not generated into the
//     response: Bun buffers a JS stream without limit when the client is slow, and ends it normally
//     when it fails — a truncated file saved as a good one (ADR 0086).
//   - upload: the file to restore arrives in slices, each under the server's request size limit.
// One of each at a time: a new one erases the last. An abandoned one goes on a one-shot timer, re-armed
// by each slice; one that outlived the bridge goes at the next boot (sweepBackupParts).
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  BACKUPS_DIR,
  estimateBackup,
  openBackup,
  restoreBackup,
  writeBackup,
  writeSafetyBackup,
  type OpenBackup,
  type RestoreResult,
} from "./backup.ts";
import type { BoardContext } from "./board-routes.ts";

/** Long enough to resume a cut download; one still running keeps its open file past it. */
const DOWNLOAD_TTL_MS = 60 * 60_000;
/** Since the last slice. */
const UPLOAD_TTL_MS = 15 * 60_000;
const CLIENT_PREFIX = "collie:";

interface Part {
  id: string;
  path: string;
  /** The name the browser saves it under (download). */
  filename: string;
  /** Bytes received (upload). */
  size: number;
  /** How many files changed or vanished under the backup and are not in it (download). */
  skipped: number;
  timer?: ReturnType<typeof setTimeout>;
}
type Slot = "download" | "upload";
const parts: Record<Slot, Part | null> = { download: null, upload: null };
let restoring = false;

function newPart(slot: Slot, stateDir: string): Part {
  const id = randomUUID();
  const filename = `herdwise-backup-${new Date().toISOString().slice(0, 10)}.json`;
  return { id, path: join(stateDir, BACKUPS_DIR, `${slot}-${id}.part`), filename, size: 0, skipped: 0 };
}

/** Take the slot's file out, so no other request can use it. The caller erases it. */
function take(slot: Slot, id: string | null): Part | null {
  const part = parts[slot];
  if (!part || part.id !== id) return null;
  clearTimeout(part.timer);
  parts[slot] = null;
  return part;
}

async function discard(slot: Slot, id: string | null): Promise<void> {
  const part = take(slot, id);
  if (part) await rm(part.path, { force: true });
}

function keep(slot: Slot, part: Part, ttl: number): void {
  clearTimeout(part.timer);
  parts[slot] = part;
  part.timer = setTimeout(() => void discard(slot, part.id).catch(() => {}), ttl);
  part.timer.unref();
}

/** Only the app's own keys, whatever the body holds. */
function clientPrefs(body: string): Record<string, string> | undefined {
  let client: unknown;
  try {
    client = (JSON.parse(body) as { client?: unknown } | null)?.client;
  } catch {
    return undefined;
  }
  if (typeof client !== "object" || client === null) return undefined;
  return Object.fromEntries(Object.entries(client).filter(([k, v]) => k.startsWith(CLIENT_PREFIX) && typeof v === "string"));
}

export async function handleBackupRoute(pathname: string, req: Request, ctx: BoardContext): Promise<Response | null> {
  if (pathname !== "/api/backup" && !pathname.startsWith("/api/backup/")) return null;
  // Reads included: a backup hands over every durable byte the plugin owns — push subscription keys and
  // the audit log with them — so the stronger door is the right one.
  const denied = ctx.guard("write");
  if (denied) return denied;
  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  const { stateDir } = ctx.cfg;
  const record = (action: string, detail: Record<string, unknown>) =>
    ctx.audit.record({ action, session: ctx.session, device: ctx.device, detail });
  const failed = (what: string, err: unknown) => ctx.json({ ok: false, error: `${what}: ${(err as Error).message}` }, 500);

  const prepare = async (client?: Record<string, string>): Promise<Part> => {
    ctx.holdOpen?.();
    await discard("download", parts.download?.id ?? null);
    const part = newPart("download", stateDir);
    part.skipped = (await writeBackup(ctx.db, stateDir, part.path, { client })).length;
    await discard("download", parts.download?.id ?? null); // another one may have finished meanwhile
    part.size = (await stat(part.path)).size;
    keep("download", part, DOWNLOAD_TTL_MS);
    record("backup.export", { bytes: part.size, skipped: part.skipped });
    return part;
  };

  if (pathname === "/api/backup/size" && req.method === "GET") return ctx.json(await estimateBackup(stateDir));

  if (pathname === "/api/backup/prepare" && req.method === "POST") {
    try {
      const { id, filename, size, skipped } = await prepare(clientPrefs(await req.text()));
      return ctx.json({ id, filename, bytes: size, skipped });
    } catch (err) {
      return failed("backup failed", err);
    }
  }

  // The prepared file, or — with no id, as a script asks — one prepared on the spot.
  if (pathname === "/api/backup" && req.method === "GET") {
    let part = parts.download;
    if (id !== null && part?.id !== id) return ctx.text("this backup is gone, prepare another", 404);
    try {
      if (id === null) part = await prepare();
    } catch (err) {
      return failed("backup failed", err);
    }
    return new Response(Bun.file(part!.path), {
      headers: {
        "content-type": "application/json",
        "content-disposition": `attachment; filename="${part!.filename}"`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
      },
    });
  }

  if (pathname === "/api/backup/upload" && req.method === "DELETE") {
    await discard("upload", id);
    return ctx.json({ ok: true });
  }

  if (pathname === "/api/backup/upload" && req.method === "POST") {
    const bytes = new Uint8Array(await req.arrayBuffer());
    let part: Part | null;
    if (id === null) {
      await discard("upload", parts.upload?.id ?? null);
      part = newPart("upload", stateDir);
    } else {
      part = parts.upload?.id === id ? parts.upload : null;
      if (!part) return ctx.text("this upload is gone, send the file again", 404);
    }
    if (Number(url.searchParams.get("offset")) !== part.size) return ctx.text(`expected offset ${part.size}`, 409);
    part.size += bytes.length; // before the write: a second slice at this offset is refused
    keep("upload", part, UPLOAD_TTL_MS);
    try {
      if (id === null) {
        await mkdir(join(stateDir, BACKUPS_DIR), { recursive: true, mode: 0o700 });
        await writeFile(part.path, bytes, { mode: 0o600, flag: "wx" });
      } else {
        await appendFile(part.path, bytes);
      }
    } catch (err) {
      await discard("upload", part.id);
      await rm(part.path, { force: true });
      return failed("the file could not be stored", err);
    }
    return ctx.json({ id: part.id, size: part.size });
  }

  // Ordered so that nothing is destroyed without a way back: validate the whole file, THEN export the
  // current state to `backups/`, and only then write.
  if (pathname === "/api/backup/restore" && req.method === "POST") {
    if (restoring) return ctx.text("a restore is already running", 409);
    restoring = true;
    ctx.holdOpen?.();
    let part: Part | null = null;
    try {
      const upload = url.searchParams.get("upload");
      if (upload !== null) {
        part = take("upload", upload);
        if (!part) return ctx.text("this upload is gone, send the file again", 404);
      } else {
        // The file itself as the body, for a script and a file under the request limit.
        part = newPart("upload", stateDir);
        await mkdir(join(stateDir, BACKUPS_DIR), { recursive: true, mode: 0o700 });
        await writeFile(part.path, new Uint8Array(await req.arrayBuffer()), { mode: 0o600, flag: "wx" });
      }
      return await restoreFrom(part.path);
    } catch (err) {
      return failed("nothing restored", err);
    } finally {
      restoring = false;
      if (part) await rm(part.path, { force: true });
    }
  }

  return ctx.text("method not allowed", 405);

  async function restoreFrom(path: string): Promise<Response> {
    const opened = await openBackup(path);
    if (!opened.ok) return ctx.text(opened.error, 400);
    const backup: OpenBackup = opened.value;

    let safetyBackup: string;
    try {
      safetyBackup = await writeSafetyBackup(ctx.db, stateDir);
    } catch (err) {
      return failed("safety backup failed, nothing restored", err);
    }

    let result: RestoreResult;
    try {
      result = await restoreBackup(ctx.db, stateDir, backup);
    } catch (err) {
      // The table half is transactional, so a throw there changed nothing; the file half may be
      // half-done. Either way the operator has `safetyBackup` — name it in the error.
      return ctx.json({ ok: false, error: `${(err as Error).message} — previous state: ${safetyBackup}`, safetyBackup }, 422);
    }
    record("backup.restore", { exportedAt: backup.exportedAt, ...result, safetyBackup });
    // The board reads sqlite per request, so cards are live immediately. Snooze, notify-prefs and
    // the push subscriptions were loaded into memory at boot and would overwrite the restored files
    // on their next save — hence the restart, which the client relays as a herdr action. The browser's
    // prefs go back to the browser that sent the file; the bridge keeps none.
    return ctx.json({ ok: true, ...result, safetyBackup, restartRequired: true, client: backup.client });
  }
}
