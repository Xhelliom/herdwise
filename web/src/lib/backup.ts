import { ApiError, withTimeout } from "./api";

// The client half of the backup (bridge/backup.ts owns the format). Neither direction holds the backup
// in the page: it can weigh gigabytes and this may be a phone. Downloading, the bridge prepares a file —
// this browser's `collie:` keys folded in — and the browser saves it like any other link. Restoring, the
// file goes up in slices, and the bridge hands the `collie:` keys back.

const BACKUP_PATH = "/api/backup";

/** Every browser-side preference is namespaced `collie:` — that prefix IS the selector. */
const CLIENT_PREFIX = "collie:";

/** Under the bridge's 26 MB request cap, and small enough for the progress to move on a slow link. */
export const SLICE_BYTES = 4 * 1024 * 1024;
const SLICE_TIMEOUT_MS = 5 * 60_000;

/** This browser's Collie preferences: theme, display prefs, push opt-out, board repo scope. */
export function collectClientPrefs(): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof localStorage === "undefined") return out;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(CLIENT_PREFIX)) continue;
    const value = localStorage.getItem(key);
    if (value !== null) out[key] = value;
  }
  return out;
}

/** The bridge refuses in text (400) and fails in JSON (422/500) — read whichever came. */
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BACKUP_PATH + path, init);
  if (res.ok) return (await res.json()) as T;
  const body = await res.text().catch(() => "");
  let message = body || `${BACKUP_PATH}${path} → ${res.status}`;
  try {
    const parsed = JSON.parse(body) as { error?: unknown };
    if (typeof parsed.error === "string") message = parsed.error;
  } catch {
    /* not JSON — it's the plain-text refusal */
  }
  throw new ApiError(message, res.status);
}

/** Roughly what a backup will weigh, and how much of the data is deliverables, in bytes. */
export interface BackupSize {
  bytes: number;
  deliverables: number;
}
export const fetchBackupSize = (signal?: AbortSignal): Promise<BackupSize> => call("/size", { signal });

export interface PreparedBackup {
  id: string;
  filename: string;
  bytes: number;
  /** Files that changed or vanished while being copied, so are not in it. */
  skipped: number;
}

/** Have the bridge prepare the file, then hand its link to the browser's own download machinery. */
export async function downloadBackup(): Promise<PreparedBackup> {
  // No timeout: the bridge writes the whole file before it answers.
  const prepared = await call<PreparedBackup>("/prepare", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client: collectClientPrefs() }),
  });
  const a = document.createElement("a");
  a.href = `${BACKUP_PATH}?id=${encodeURIComponent(prepared.id)}`;
  a.download = prepared.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  return prepared;
}

export interface RestoreResult {
  ok: true;
  tables: Record<string, number>;
  files: number;
  /** Host path of the pre-import export the bridge took first. */
  safetyBackup: string;
  restartRequired: boolean;
  /** How many `collie:` prefs this browser took back from the file. */
  clientPrefs: number;
}

/** Put a backup's `client` half back into localStorage. Returns how many keys were written. */
export function applyClientPrefs(client: Record<string, string> | undefined): number {
  if (!client || typeof localStorage === "undefined") return 0;
  let n = 0;
  for (const [key, value] of Object.entries(client)) {
    // Only our own namespace, even from our own file — the document was on a filesystem in between.
    if (!key.startsWith(CLIENT_PREFIX) || typeof value !== "string") continue;
    localStorage.setItem(key, value);
    n++;
  }
  return n;
}

/**
 * Restore from a backup file: send it in slices (`onProgress`: 0 to 1), then the bridge validates it,
 * exports the current state as a safety net and restores; this browser takes its own prefs back. The
 * caller reloads to see them applied.
 */
export async function restoreBackup(file: File, onProgress: (sent: number) => void): Promise<RestoreResult> {
  let id = "";
  try {
    let offset = 0;
    do {
      const slice = file.slice(offset, offset + SLICE_BYTES);
      const sent = await call<{ id: string }>(`/upload?offset=${offset}${id && `&id=${id}`}`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: slice,
        signal: withTimeout(null, SLICE_TIMEOUT_MS),
      });
      id = sent.id;
      offset += SLICE_BYTES;
      onProgress(Math.min(1, offset / file.size));
    } while (offset < file.size);
    // No timeout: validating, exporting and restoring gigabytes takes minutes.
    const { client, ...result } = await call<Omit<RestoreResult, "clientPrefs"> & { client?: Record<string, string> }>(
      `/restore?upload=${id}`,
      { method: "POST" },
    );
    return { ...result, clientPrefs: applyClientPrefs(client) };
  } catch (err) {
    // The bridge erases an abandoned upload by itself; this only frees its disk sooner.
    if (id) void fetch(`${BACKUP_PATH}/upload?id=${id}`, { method: "DELETE" }).catch(() => {});
    throw err;
  }
}
