import { createReadStream } from "node:fs";
import { mkdir, open, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";

import type { BoardDb } from "./db.ts";

// One-file backup of everything Herdwise persists, and the restore that reads it back. The routes and
// their temporary files are backup-routes.ts.
//
// FORMAT, version 2: one JSON value per line, written and read as it goes — the deliverables weigh
// gigabytes, and one JSON string of them runs out of memory. In order:
//   {"kind","version","exportedAt"}         the header
//   {"table":"card"}                        a table, then each of its rows:
//   {"table":"card","row":{…}}
//   {"file":"uploads/a.png","data":"…"}     a file's bytes, base64, at most CHUNK_BYTES per line, then
//   {"file":"uploads/a.png","size":123}     the line that closes it — or "dropped":true when it changed
//                                           while being read: what came before it is to be forgotten
//   {"client":{…}}                          the browser's `collie:` prefs, when it sent them
//   {"end":{"rows","files","bytes","skipped"}}   the totals. No such line: the file is truncated.
// Rows and NOT board.db's bytes: the database is open with WAL, so copying it mid-write would capture a
// torn page. Files are walked, never listed by name: a state file added later lands in the backup
// without anyone remembering it here.
//
// Version 1 was a single JSON document ({@link BackupDocument}); it is still restored, never written.
//
// RESTORING is the dangerous direction, so it is the paranoid one: the whole file is validated before
// anything is touched, the CURRENT state is exported to `backups/` first (no net, no import), and every
// path is checked against {@link isSafeRelPath} — a backup is operator-supplied input that gets written
// straight into a 0700 directory.

export const BACKUP_KIND = "collie-board-backup";
export const BACKUP_VERSION = 2;

/** File bytes per line. A multiple of 3, so the lines' base64 also concatenates into the file's own. */
export const CHUNK_BYTES = 768 * 1024;

/** No line of ours comes near it; a file with no line break must not be read whole into memory. */
const MAX_LINE_BYTES = 256 * 1024 * 1024;
/** A version 1 backup was built as one string, so none is longer than a string can be. */
const MAX_DOCUMENT_BYTES = 2 ** 31;

/** Rebuilt from the row dump — their bytes are skipped on the way out and refused on the way in. */
const DB_FILES = /^board\.db(-wal|-shm)?$/;

/**
 * The peers' secrets (ADR 0049): a backup is downloaded to a browser, where no token may go, and a
 * restored one would declare a peer nobody paired. Never exported, never restored — a lost
 * `peers.toml` is mended by pairing again.
 */
const SECRET_FILES = /^(node|peers)\.toml(\.\d+\.tmp)?$/;

/**
 * Where a pre-import safety export lands, under the state dir, and the routes' temporary files with it.
 * Excluded from the walk in both directions — a backup of the backups doubles in size every time.
 */
export const BACKUPS_DIR = "backups";
// voice-previews: a regenerable audio cache; voice-journal: what was said in calls, local and gone after 7 days.
const SKIPPED_DIRS = new Set([BACKUPS_DIR, "voice-previews", "voice-journal"]);

/** A version 1 backup, whole. */
export interface BackupDocument {
  kind: typeof BACKUP_KIND;
  version: number;
  exportedAt: string;
  db: Record<string, unknown[]>;
  files: { path: string; encoding: "utf8" | "base64"; content: string }[];
}

/**
 * The path of every regular file under `dir`, recursively, `/`-separated and sorted.
 *
 * Best-effort like the uploads sweep: an unreadable directory is skipped, never fatal. Symlinks are
 * skipped too (`isFile()` is false for them), which also keeps the walk inside the state dir.
 */
async function* walkFiles(dir: string, prefix = ""): AsyncGenerator<string> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = prefix + entry.name;
    if (entry.isDirectory()) {
      if (prefix || !SKIPPED_DIRS.has(entry.name)) yield* walkFiles(join(dir, entry.name), `${path}/`);
    } else if (entry.isFile() && !DB_FILES.test(entry.name) && !SECRET_FILES.test(path)) {
      yield path;
    }
  }
}

const toLine = (v: unknown): string => `${JSON.stringify(v)}\n`;

/** One file's lines, exactly as long as it was when opened (audit.log grows meanwhile). Throws if it shrank. */
async function* fileLines(stateDir: string, path: string): AsyncGenerator<string, number> {
  const fh = await open(join(stateDir, path), "r");
  try {
    const { size } = await fh.stat();
    const buf = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, size));
    for (let at = 0; at < size; ) {
      const want = Math.min(CHUNK_BYTES, size - at);
      let got = 0;
      while (got < want) {
        const { bytesRead } = await fh.read(buf, got, want - got, at + got);
        if (bytesRead === 0) throw new Error("file shrank while being read");
        got += bytesRead;
      }
      yield toLine({ file: path, data: buf.toString("base64", 0, got) });
      at += got;
    }
    yield toLine({ file: path, size });
    return size;
  } finally {
    await fh.close().catch(() => {});
  }
}

export interface BackupOptions {
  now?: number;
  /** No file: for a caller that overwrites none (sharing a board). */
  tablesOnly?: boolean;
  /** The browser's own preferences. */
  client?: Record<string, string>;
}

/** The whole durable state, line by line. `now` is injectable so tests are deterministic. */
export async function* backupLines(db: BoardDb, stateDir: string, opts: BackupOptions = {}): AsyncGenerator<string> {
  yield toLine({ kind: BACKUP_KIND, version: BACKUP_VERSION, exportedAt: new Date(opts.now ?? Date.now()).toISOString() });

  let rows = 0;
  // shortcut: the rows (not the files) are held in memory, so they are one consistent instant; read them through a
  // second connection's snapshot if board.db ever weighs gigabytes.
  const tables = db.dump();
  for (const [table, list] of Object.entries(tables)) {
    yield toLine({ table });
    for (const row of list) yield toLine({ table, row });
    rows += list.length;
    delete tables[table];
  }

  let files = 0;
  let bytes = 0;
  const skipped: string[] = [];
  if (!opts.tablesOnly) {
    for await (const path of walkFiles(stateDir)) {
      // A name the restore would refuse must not make the whole backup unrestorable.
      let whole = false;
      for (let attempt = 0; attempt < 2 && !whole && isSafeRelPath(path); attempt++) {
        try {
          bytes += yield* fileLines(stateDir, path);
          whole = true;
        } catch {
          yield toLine({ file: path, dropped: true });
        }
      }
      if (whole) files++;
      else skipped.push(path);
    }
  }
  if (opts.client) yield toLine({ client: opts.client });
  yield toLine({ end: { rows, files, bytes, skipped } });
}

/**
 * Write a backup to `path`, a new 0600 file, and return the files it could not hold. A failure (disk
 * full) erases what was written, then throws.
 */
export async function writeBackup(db: BoardDb, stateDir: string, path: string, opts: BackupOptions = {}): Promise<string[]> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const fh = await open(path, "wx", 0o600);
  try {
    let pending = "";
    let last = "";
    for await (const line of backupLines(db, stateDir, opts)) {
      pending += line;
      last = line;
      if (pending.length < CHUNK_BYTES) continue;
      await fh.appendFile(pending);
      pending = "";
    }
    await fh.appendFile(pending);
    await fh.sync();
    await fh.close();
    return (JSON.parse(last) as { end: { skipped: string[] } }).end.skipped;
  } catch (err) {
    await fh.close().catch(() => {});
    await rm(path, { force: true });
    throw err;
  }
}

/** Roughly what a backup will weigh, and the deliverables' share of the data. */
export async function estimateBackup(stateDir: string): Promise<{ bytes: number; deliverables: number }> {
  const sizeOf = async (path: string) => (await stat(join(stateDir, path)).catch(() => null))?.size ?? 0;
  let files = 0;
  let deliverables = 0;
  for await (const path of walkFiles(stateDir)) {
    const size = await sizeOf(path);
    files += size;
    if (path.startsWith("deliverables/")) deliverables += size;
  }
  return { bytes: Math.ceil((files * 4) / 3) + (await sizeOf("board.db")), deliverables };
}

/** Erase the temporary files a stopped bridge left in `backups/`. At boot only: nothing is being written yet. */
export async function sweepBackupParts(stateDir: string): Promise<void> {
  const dir = join(stateDir, BACKUPS_DIR);
  for (const name of await readdir(dir).catch(() => [])) {
    if (name.endsWith(".part")) await rm(join(dir, name), { force: true });
  }
}

// ── restore ──────────────────────────────────────────────────────────────────

/**
 * Whether a `files[].path` from an untrusted document may be written under the state dir.
 *
 * This is the trust boundary: the document is a file the operator picked on their phone, and its
 * paths are joined onto a directory holding push keys and card specs. Refused: absolute paths,
 * anything with a `..` or `.` segment, backslashes and NULs (a Windows-flavoured escape), the
 * database files (they are restored from `db`, not from bytes), and the safety-backup directory.
 */
export function isSafeRelPath(path: string): boolean {
  if (!path || path.length > 255) return false;
  if (path.startsWith("/") || path.includes("\\") || path.includes("\0")) return false;
  const parts = path.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return false;
  if (parts[0] === BACKUPS_DIR) return false;
  return !DB_FILES.test(parts[parts.length - 1]!);
}

/** A row is written straight into SQL, so every value has to be something SQLite can bind. */
function isScalarRow(row: unknown): row is Record<string, unknown> {
  if (typeof row !== "object" || row === null || Array.isArray(row)) return false;
  return Object.values(row).every(
    (v) => v === null || ["string", "number", "boolean"].includes(typeof v),
  );
}

/**
 * Validate an untrusted version 1 document into a {@link BackupDocument}, or say why it isn't one. Pure, and the
 * only thing standing between a file off a phone and a `DELETE FROM card` — so it checks the shape
 * WHOLE (every table, every row, every path) before the caller touches anything.
 */
export function parseBackup(v: unknown): { ok: true; value: BackupDocument } | { ok: false; error: string } {
  if (typeof v !== "object" || v === null) return { ok: false, error: "not a backup file" };
  const o = v as Record<string, unknown>;
  if (o.kind !== BACKUP_KIND) return { ok: false, error: "not a Herdwise backup" };
  if (typeof o.version !== "number" || !Number.isInteger(o.version) || o.version < 1) {
    return { ok: false, error: "bad version" };
  }
  // A NEWER backup may carry a shape this build doesn't know how to write back — refuse rather
  // than restore half of it. Older ones are fine: the restore ignores what it doesn't recognise.
  if (o.version > 1) return { ok: false, error: `backup version ${o.version} is newer than this Herdwise` };
  if (typeof o.exportedAt !== "string") return { ok: false, error: "bad exportedAt" };

  if (typeof o.db !== "object" || o.db === null || Array.isArray(o.db)) {
    return { ok: false, error: "bad db" };
  }
  for (const [table, rows] of Object.entries(o.db as Record<string, unknown>)) {
    if (!Array.isArray(rows)) return { ok: false, error: `bad db.${table}` };
    if (!rows.every(isScalarRow)) return { ok: false, error: `bad row in db.${table}` };
  }

  if (!Array.isArray(o.files)) return { ok: false, error: "bad files" };
  for (const f of o.files) {
    if (typeof f !== "object" || f === null) return { ok: false, error: "bad file entry" };
    const file = f as Record<string, unknown>;
    if (typeof file.path !== "string" || !isSafeRelPath(file.path)) {
      return { ok: false, error: `unsafe path: ${String(file.path)}` };
    }
    if (file.encoding !== "utf8" && file.encoding !== "base64") {
      return { ok: false, error: `bad encoding for ${file.path}` };
    }
    if (typeof file.content !== "string") return { ok: false, error: `bad content for ${file.path}` };
  }

  return { ok: true, value: o as unknown as BackupDocument };
}

/** What is wrong with the file, as opposed to with the disk it is read from. */
class BackupError extends Error {}

/** A piece of a file on its way back: some bytes, or the word that it is complete (or to be forgotten). */
interface FilePiece {
  path: string;
  data?: Buffer;
  done?: "whole" | "dropped";
}

/** A validated backup: the rows, and the files to be read again piece by piece. */
export interface OpenBackup {
  exportedAt: string;
  tables: Record<string, unknown[]>;
  client?: Record<string, string>;
  files(): AsyncIterable<FilePiece>;
}

function isStringMap(v: unknown): v is Record<string, string> {
  return typeof v === "object" && v !== null && !Array.isArray(v) && Object.values(v).every((x) => typeof x === "string");
}

/** A version 1 document, once {@link parseBackup} accepted it. */
export function fromDocument(doc: BackupDocument): OpenBackup {
  const client = (doc as { client?: unknown }).client;
  return {
    exportedAt: doc.exportedAt,
    tables: doc.db,
    ...(isStringMap(client) && { client }),
    async *files() {
      for (const f of doc.files) yield { path: f.path, data: Buffer.from(f.content, f.encoding), done: "whole" as const };
    },
  };
}

/** The file's lines, parsed. Split on the byte: node's readline also splits on U+2028, which JSON leaves raw. */
async function* readRecords(path: string): AsyncGenerator<Record<string, unknown>> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const parse = (parts: Buffer[]) => {
    let v: unknown;
    try {
      v = JSON.parse(decoder.decode(Buffer.concat(parts)));
    } catch {
      throw new BackupError("truncated or damaged backup: a line is not valid JSON");
    }
    if (typeof v !== "object" || v === null) throw new BackupError("unknown line in the backup");
    return v as Record<string, unknown>;
  };
  let parts: Buffer[] = [];
  let held = 0;
  for await (const chunk of createReadStream(path, { highWaterMark: 1 << 20 }) as AsyncIterable<Buffer>) {
    let from = 0;
    for (let at = chunk.indexOf(10); at !== -1; at = chunk.indexOf(10, from)) {
      parts.push(chunk.subarray(from, at));
      yield parse(parts);
      parts = [];
      held = 0;
      from = at + 1;
    }
    if (from < chunk.length) parts.push(chunk.subarray(from));
    held += chunk.length - from;
    if (held > MAX_LINE_BYTES) throw new BackupError("not a backup file");
  }
  if (held > 0) yield parse(parts);
}

/** Read a version 2 file from end to end, keeping its rows and checking everything else. */
async function scan(path: string, exportedAt: string): Promise<OpenBackup> {
  // No prototype: table names come from the file.
  const tables: Record<string, unknown[]> = Object.create(null) as Record<string, unknown[]>;
  let client: Record<string, string> | undefined;
  let end: Record<string, unknown> | null = null;
  let current: { path: string; bytes: number } | null = null;
  const seen = { rows: 0, files: 0, bytes: 0 };
  let first = true;

  for await (const r of readRecords(path)) {
    if (first) {
      first = false; // the header, read by openBackup
      continue;
    }
    if (end) throw new BackupError("data after the last line");
    if (current && r.file !== current.path) throw new BackupError(`${current.path} is incomplete`);
    if ("file" in r) {
      if (typeof r.file !== "string" || !isSafeRelPath(r.file)) throw new BackupError(`unsafe path: ${String(r.file)}`);
      current ??= { path: r.file, bytes: 0 };
      if (typeof r.data === "string") {
        const data = Buffer.from(r.data, "base64");
        if (data.toString("base64") !== r.data) throw new BackupError(`bad encoding for ${r.file}`);
        current.bytes += data.length;
        continue;
      }
      if (r.dropped !== true) {
        if (r.size !== current.bytes) throw new BackupError(`wrong size for ${r.file}`);
        seen.files++;
        seen.bytes += current.bytes;
      }
      current = null;
    } else if (typeof r.table === "string") {
      const rows = (tables[r.table] ??= []);
      if (!("row" in r)) continue;
      if (!isScalarRow(r.row)) throw new BackupError(`bad row in ${r.table}`);
      rows.push(r.row);
      seen.rows++;
    } else if (isStringMap(r.client)) {
      client = r.client;
    } else if (typeof r.end === "object" && r.end !== null) {
      end = r.end as Record<string, unknown>;
    } else {
      throw new BackupError("unknown line in the backup");
    }
  }
  if (!end) throw new BackupError("truncated backup: its last line is missing");
  if (end.rows !== seen.rows || end.files !== seen.files || end.bytes !== seen.bytes) {
    throw new BackupError("damaged backup: the totals don't match");
  }

  return {
    exportedAt,
    tables,
    ...(client && { client }),
    async *files() {
      for await (const r of readRecords(path)) {
        if (typeof r.file !== "string") continue;
        if (typeof r.data === "string") yield { path: r.file, data: Buffer.from(r.data, "base64") };
        else yield { path: r.file, done: r.dropped === true ? ("dropped" as const) : ("whole" as const) };
      }
    },
  };
}

/** Validate a backup file of either version WHOLE, writing nothing. Its files are read again from `path` later. */
export async function openBackup(path: string): Promise<{ ok: true; value: OpenBackup } | { ok: false; error: string }> {
  const fh = await open(path, "r");
  let head: string;
  let size: number;
  try {
    size = (await fh.stat()).size;
    const buf = Buffer.alloc(4096);
    head = buf.toString("utf8", 0, (await fh.read(buf, 0, buf.length, 0)).bytesRead);
  } finally {
    await fh.close();
  }

  let header: Record<string, unknown> | null = null;
  try {
    header = JSON.parse(head.split("\n", 1)[0]!) as Record<string, unknown> | null;
  } catch {
    /* no one-line header: a version 1 document, or not ours */
  }
  try {
    if (header?.kind === BACKUP_KIND && header.version === BACKUP_VERSION) {
      if (typeof header.exportedAt !== "string") throw new BackupError("bad exportedAt");
      return { ok: true, value: await scan(path, header.exportedAt) };
    }
    if (!head.trimStart().startsWith("{") || size >= MAX_DOCUMENT_BYTES) throw new BackupError("not a backup file");
    let doc: unknown;
    try {
      doc = JSON.parse(await readFile(path, "utf8"));
    } catch (err) {
      if (err instanceof SyntaxError) throw new BackupError("not a backup file: invalid JSON");
      throw err;
    }
    const parsed = parseBackup(doc);
    return parsed.ok ? { ok: true, value: fromDocument(parsed.value) } : parsed;
  } catch (err) {
    if (err instanceof BackupError) return { ok: false, error: err.message };
    throw err;
  }
}

/**
 * Export the CURRENT state to `<stateDir>/backups/pre-import-<ts>.json` and return its path.
 *
 * The safety net, taken before a restore overwrites anything. Written on the HOST, not downloaded:
 * a file the browser may or may not have finished saving is not a net. It only gets its name once
 * complete. A failure here is fatal to the import by design — see the route.
 *
 * `tablesOnly` is for a caller that overwrites no file (sharing a board): the deliverables can weigh
 * gigabytes.
 */
export async function writeSafetyBackup(
  db: BoardDb,
  stateDir: string,
  now: number = Date.now(),
  tablesOnly = false,
): Promise<string> {
  // `:` is legal here but not on Windows, and this file is meant to be copied off the host.
  const stamp = new Date(now).toISOString().replace(/[:.]/g, "-");
  const path = join(stateDir, BACKUPS_DIR, `pre-import-${stamp}.json`);
  await writeBackup(db, stateDir, `${path}.part`, { now, tablesOnly });
  await rename(`${path}.part`, path);
  return path;
}

export interface RestoreResult {
  /** Rows written, per table. */
  tables: Record<string, number>;
  /** Files written under the state dir. */
  files: number;
}

/**
 * Write a validated backup back over the live state: tables first (one transaction), then files.
 *
 * MERGE, not wipe. A table present in the backup replaces that table's contents; a table absent
 * from it is left alone. Files are overwritten by path and nothing is deleted — the state dir may
 * hold things a restore has no business removing (an in-flight upload, a newer audit line), and
 * with the safety export already on disk, the less destructive half of that trade is the right one.
 */
export async function restoreBackup(db: BoardDb, stateDir: string, backup: OpenBackup): Promise<RestoreResult> {
  const tables = db.restore(backup.tables);
  let files = 0;
  // Each file is written beside its place and renamed over it: never half a file, and a symlink planted
  // there is replaced rather than followed.
  let out: { tmp: string; fh: Awaited<ReturnType<typeof open>> } | null = null;
  try {
    for await (const piece of backup.files()) {
      if (SECRET_FILES.test(piece.path)) continue;
      const abs = join(stateDir, piece.path);
      if (!out) {
        await mkdir(dirname(abs), { recursive: true, mode: 0o700 });
        const tmp = join(dirname(abs), `.restore-${randomUUID()}`);
        out = { tmp, fh: await open(tmp, "wx", 0o600) };
      }
      if (piece.data) await out.fh.appendFile(piece.data);
      if (!piece.done) continue;
      await out.fh.close();
      if (piece.done === "whole") {
        await rename(out.tmp, abs);
        files++;
      } else {
        await rm(out.tmp, { force: true });
      }
      out = null;
    }
  } finally {
    if (out) {
      await out.fh.close().catch(() => {});
      await rm(out.tmp, { force: true });
    }
  }
  return { tables, files };
}
