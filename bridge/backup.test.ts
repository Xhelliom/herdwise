import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { randomBytes } from "node:crypto";
import * as fsp from "node:fs/promises";
import { mkdir, mkdtemp, open, readdir, readFile, rm, stat, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  BACKUPS_DIR,
  CHUNK_BYTES,
  backupLines,
  fromDocument,
  isSafeRelPath,
  openBackup,
  parseBackup,
  restoreBackup,
  sweepBackupParts,
  writeBackup,
  writeSafetyBackup,
  type BackupDocument,
} from "./backup.ts";
import { handleBoardRoute } from "./board-routes.ts";
import { BoardDb } from "./db.ts";
import { startTestServer } from "./test-server.ts";
import { canSymlink } from "../scripts/test-env.ts";

// The backup's two halves: the state-dir walk (what gets in) and the row dump — then the same two
// coming back, including the trust boundary the restore's paths cross.

const dirs: string[] = [];
async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), "collie-backup-"));
  dirs.push(dir);
  return dir;
}

afterAll(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
});

type Line = Record<string, unknown>;

/** A backup's lines, parsed. */
async function linesOf(db: BoardDb, dir: string, opts?: Parameters<typeof backupLines>[2]): Promise<Line[]> {
  const out: Line[] = [];
  for await (const line of backupLines(db, dir, opts)) out.push(JSON.parse(line) as Line);
  return out;
}
const parsedLines = (text: string): Line[] => text.trimEnd().split("\n").map((l) => JSON.parse(l) as Line);
/** The paths a backup holds whole. */
const pathsIn = (lines: Line[]) => lines.filter((l) => "file" in l && "size" in l).map((l) => l.file);
const titlesIn = (lines: Line[]) => lines.filter((l) => l.table === "card" && l.row).map((l) => (l.row as { title: string }).title);

/** Write `lines` as a backup file and open it. */
async function openLines(lines: unknown[]) {
  const path = join(await tempDir(), "b.json");
  await writeFile(path, lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
  return openBackup(path);
}

describe("backupLines", () => {
  test("header first, every table, the state dir's files but not the database, then the totals", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "snooze.json"), '{"until":42}');
    await writeFile(join(dir, "board.db"), "SQLite format 3\0");
    await writeFile(join(dir, "board.db-wal"), "wal");
    await mkdir(join(dir, "uploads"), { recursive: true });
    await writeFile(join(dir, "uploads", "shot.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const db = new BoardDb(":memory:");
    db.createCard({ title: "Back it up" });
    const tables = Object.keys(db.dump());

    const lines = await linesOf(db, dir, { now: 1_700_000_000_000, client: { "collie:theme": "dark" } });
    db.close();

    expect(lines[0]).toEqual({ kind: "collie-board-backup", version: 2, exportedAt: "2023-11-14T22:13:20.000Z" });
    // Every table, not just the ones with rows — a restore needs to know `repo_pref` was empty.
    expect(lines.filter((l) => "table" in l && !("row" in l)).map((l) => l.table)).toEqual(tables);
    expect(titlesIn(lines)).toEqual(["Back it up"]);
    expect(pathsIn(lines)).toEqual(["snooze.json", "uploads/shot.png"]);
    expect(lines).toContainEqual({ file: "uploads/shot.png", data: "iVBORw==" });
    expect(lines.at(-2)).toEqual({ client: { "collie:theme": "dark" } });
    expect(lines.at(-1)).toEqual({ end: { rows: expect.any(Number), files: 2, bytes: 16, skipped: [] } });
  });

  test("leaves out what never belongs: safety exports, voice caches, the peers' secrets (ADR 0049)", async () => {
    const dir = await tempDir();
    for (const d of [BACKUPS_DIR, "voice-previews", "voice-journal"]) {
      await mkdir(join(dir, d));
      await writeFile(join(dir, d, "x.json"), "{}");
    }
    await writeFile(join(dir, "node.toml"), 'name = "b"\n');
    await writeFile(join(dir, "peers.toml"), 'token = "secret"\n');
    const db = new BoardDb(":memory:");
    expect(pathsIn(await linesOf(db, dir))).toEqual([]);
    db.close();
  });

  test("a state dir that doesn't exist yet has no file, and that is not an error", async () => {
    const db = new BoardDb(":memory:");
    expect(pathsIn(await linesOf(db, join(await tempDir(), "nope")))).toEqual([]);
    db.close();
  });

  test("a file that shrinks or vanishes while it is read never corrupts the backup", async () => {
    const dir = await tempDir();
    const db = new BoardDb(":memory:");
    const body = randomBytes(CHUNK_BYTES * 2 + 5);
    await writeFile(join(dir, "a-shrinks.bin"), body);
    await writeFile(join(dir, "b-vanishes.bin"), body);
    await writeFile(join(dir, "c-stays.bin"), body);
    const out = join(await tempDir(), "b.json");
    const fh = await open(out, "w");
    let hit = false;
    for await (const line of backupLines(db, dir)) {
      await fh.appendFile(line);
      if (!hit && line.startsWith('{"file":"a-shrinks.bin"')) {
        hit = true;
        await truncate(join(dir, "a-shrinks.bin"), 10);
        await rm(join(dir, "b-vanishes.bin"));
      }
    }
    await fh.close();

    const opened = await openBackup(out);
    if (!opened.ok) throw new Error(opened.error);
    const target = await tempDir();
    await restoreBackup(db, target, opened.value);
    db.close();
    // Read again at its new size; the one that is gone is named in the last line.
    expect((await readdir(target)).sort()).toEqual(["a-shrinks.bin", "c-stays.bin"]);
    expect((await readFile(join(target, "a-shrinks.bin"))).equals(body.subarray(0, 10))).toBe(true);
    expect((await readFile(join(target, "c-stays.bin"))).equals(body)).toBe(true);
    expect(parsedLines(await readFile(out, "utf8")).at(-1)).toMatchObject({ end: { files: 2, skipped: ["b-vanishes.bin"] } });
  });
});

test("round trip: the same rows and the same bytes, deliverables included", async () => {
  const dir = await tempDir();
  const files: Record<string, Buffer> = {
    "snooze.json": Buffer.from('{"note":"é\u2028"}'),
    "empty.txt": Buffer.alloc(0),
    "deliverables/c1/exact.bin": randomBytes(CHUNK_BYTES),
    "deliverables/c1/big.bin": randomBytes(CHUNK_BYTES * 2 + 1),
  };
  await mkdir(join(dir, "deliverables", "c1"), { recursive: true });
  for (const [path, bytes] of Object.entries(files)) await writeFile(join(dir, path), bytes);
  const db = new BoardDb(":memory:");
  db.createCard({ title: "un", spec: "ligne\nséparée\u2028ici" });
  db.setRepoHidden("/r", true);
  const out = join(await tempDir(), "b.json");
  await writeBackup(db, dir, out, { client: { "collie:theme": "dark" } });

  const opened = await openBackup(out);
  if (!opened.ok) throw new Error(opened.error);
  expect(opened.value.client).toEqual({ "collie:theme": "dark" });
  const other = new BoardDb(":memory:");
  other.createCard({ title: "replaced" });
  const target = await tempDir();
  const result = await restoreBackup(other, target, opened.value);

  expect(other.dump()).toEqual(db.dump());
  expect(result.files).toBe(4);
  for (const [path, bytes] of Object.entries(files)) {
    expect((await readFile(join(target, path))).equals(bytes)).toBe(true);
  }
  if (process.platform !== "win32") expect((await stat(join(target, "snooze.json"))).mode & 0o777).toBe(0o600);
  db.close();
  other.close();
});

test("a planted peers.toml is never restored (ADR 0049)", async () => {
  const dir = await tempDir();
  await writeFile(join(dir, "peers.toml"), 'token = "secret"\n');
  const db = new BoardDb(":memory:");
  const result = await restoreBackup(db, dir, fromDocument({
    kind: "collie-board-backup",
    version: 1,
    exportedAt: "2026-10-26T09:00:00.000Z",
    db: {},
    files: [{ path: "peers.toml", encoding: "utf8", content: "planted" }],
  }));
  expect(result.files).toBe(0);
  expect(await readFile(join(dir, "peers.toml"), "utf8")).toBe('token = "secret"\n');
  db.close();
});

describe("openBackup", () => {
  const header = { kind: "collie-board-backup", version: 2, exportedAt: "2026-12-22T09:00:00.000Z" };
  const end = (rows: number, files: number, bytes: number) => ({ end: { rows, files, bytes, skipped: [] } });
  const ab = [{ file: "a.txt", data: "YWI=" }, { file: "a.txt", size: 2 }];

  test("accepts a whole file", async () => {
    expect(await openLines([header, { table: "card" }, { table: "card", row: { id: "a" } }, ...ab, end(1, 1, 2)])).toMatchObject({ ok: true });
  });

  test.each<[string, unknown[], string]>([
    ["cut before the last line", [header, { table: "card" }, ...ab], "truncated"],
    ["only a header", [header], "truncated"],
    ["a line lost in the middle", [header, ...ab, end(1, 1, 2)], "totals"],
    ["data after the last line", [header, end(0, 0, 0), { table: "card" }], "after the last line"],
    ["a file cut short", [header, ab[0], { file: "a.txt", size: 9 }, end(0, 1, 9)], "size"],
    ["a file never closed", [header, ab[0], { table: "card" }, end(0, 0, 0)], "a.txt"],
    ["an escaping path", [header, { file: "../../evil", size: 0 }, end(0, 1, 0)], "unsafe path"],
    ["a path into the safety exports", [header, { file: "backups/x.json", size: 0 }, end(0, 1, 0)], "unsafe path"],
    ["bad base64", [header, { file: "a.txt", data: "Y*I=" }, { file: "a.txt", size: 2 }, end(0, 1, 2)], "encoding"],
    ["a row SQLite can't bind", [header, { table: "card", row: { id: { nested: 1 } } }, end(1, 0, 0)], "bad row"],
    ["an unknown line", [header, { what: 1 }, end(0, 0, 0)], "unknown line"],
    ["a newer format", [{ ...header, version: 99 }], "newer"],
    ["another kind of file", [{ kind: "nope", version: 2 }], "not a"],
  ])("refuses %s", async (_name, lines, error) => {
    expect(await openLines(lines)).toMatchObject({ ok: false, error: expect.stringContaining(error) });
  });

  test("refuses a file cut in the middle of a line, and one that is no JSON at all", async () => {
    const path = join(await tempDir(), "b.json");
    await writeFile(path, `${JSON.stringify(header)}\n{"table":"ca`);
    expect(await openBackup(path)).toMatchObject({ ok: false });
    await writeFile(path, "\x89PNG");
    expect(await openBackup(path)).toMatchObject({ ok: false, error: expect.stringContaining("not a") });
    await writeFile(path, "");
    expect(await openBackup(path)).toMatchObject({ ok: false });
  });
});

describe("isSafeRelPath", () => {
  test("accepts a state-dir path and refuses everything that escapes or overwrites", () => {
    expect(isSafeRelPath("snooze.json")).toBe(true);
    expect(isSafeRelPath("uploads/shot.png")).toBe(true);

    expect(isSafeRelPath("../../.ssh/authorized_keys")).toBe(false);
    expect(isSafeRelPath("uploads/../../etc/passwd")).toBe(false);
    expect(isSafeRelPath("/etc/passwd")).toBe(false);
    expect(isSafeRelPath("uploads\\..\\evil")).toBe(false);
    expect(isSafeRelPath("bad\0.json")).toBe(false);
    expect(isSafeRelPath("board.db")).toBe(false); // restored from `db`, never from bytes
    expect(isSafeRelPath("board.db-wal")).toBe(false);
    expect(isSafeRelPath(`${BACKUPS_DIR}/pre-import.json`)).toBe(false);
    expect(isSafeRelPath("")).toBe(false);
  });
});

describe("parseBackup", () => {
  const good: BackupDocument = {
    kind: "collie-board-backup",
    version: 1,
    exportedAt: "2026-08-05T09:41:12.000Z",
    db: { card: [{ id: "a", title: "t" }] },
    files: [{ path: "snooze.json", encoding: "utf8", content: "{}" }],
  };

  test("accepts a document this build wrote", () => {
    const parsed = parseBackup(structuredClone(good));
    expect(parsed.ok).toBe(true);
  });

  test("refuses anything that isn't one of ours", () => {
    expect(parseBackup(null)).toMatchObject({ ok: false });
    expect(parseBackup({ ...good, kind: "something-else" })).toMatchObject({ ok: false });
    expect(parseBackup({ ...good, db: [] })).toMatchObject({ ok: false });
    expect(parseBackup({ ...good, files: {} })).toMatchObject({ ok: false });
  });

  test("refuses a backup newer than this build rather than restore half of it", () => {
    expect(parseBackup({ ...good, version: 99 })).toMatchObject({
      ok: false,
      error: expect.stringContaining("newer"),
    });
  });

  test("refuses a row carrying something SQLite can't bind", () => {
    expect(parseBackup({ ...good, db: { card: [{ id: { nested: true } }] } })).toMatchObject({
      ok: false,
    });
  });

  test("refuses a path that would escape the state dir", () => {
    const evil = { ...good, files: [{ ...good.files[0]!, path: "../../evil.json" }] };
    expect(parseBackup(evil)).toMatchObject({ ok: false, error: expect.stringContaining("unsafe") });
  });
});

describe("restore", () => {
  test.skipIf(!canSymlink)("writes through a planted symlink's place, not through the symlink", async () => {
    const dir = await tempDir();
    const outside = join(await tempDir(), "outside.json");
    await writeFile(outside, "untouched");
    await symlink(outside, join(dir, "notify-prefs.json"));
    const db = new BoardDb(":memory:");

    await restoreBackup(db, dir, fromDocument({
      kind: "collie-board-backup",
      version: 1,
      exportedAt: "2026-08-05T09:41:12.000Z",
      db: {},
      files: [{ path: "notify-prefs.json", encoding: "utf8", content: "restored" }],
    }));
    db.close();

    expect(await readFile(outside, "utf8")).toBe("untouched");
    expect(await readFile(join(dir, "notify-prefs.json"), "utf8")).toBe("restored");
  });

  test("a table missing from the backup is left alone, not emptied", async () => {
    const dir = await tempDir();
    const db = new BoardDb(":memory:");
    db.setRepoHidden("/home/me/git/thing", true);
    db.createCard({ title: "gone after the restore" });

    db.restore({ card: [] });

    expect(db.listCards()).toEqual([]);
    expect(db.dump().repo_pref).toHaveLength(1);
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  test("rolls back whole when a row breaks a constraint", async () => {
    const db = new BoardDb(":memory:");
    const card = db.createCard({ title: "keep me" });

    expect(() =>
      // A session whose card_id points nowhere — deferred FKs still refuse it at COMMIT.
      db.restore({ session: [{ id: "s1", card_id: "no-such-card", started_at: 1 }] }),
    ).toThrow();
    expect(db.listCards().map((c) => c.id)).toEqual([card.id]);
    db.close();
  });
});

describe("the backup routes", () => {
  // Just enough BoardContext for the backup routes — they touch db, cfg.stateDir and audit.
  function routeCtx(store: BoardDb, stateDir: string, denied: Response | null = null) {
    return {
      db: store,
      cfg: { stateDir },
      audit: { record() {} },
      session: "default",
      guard: () => denied,
      device: null,
      json: (data: unknown, status?: number) => Response.json(data, { status: status ?? 200 }),
      text: (body: string, status: number) => new Response(body, { status }),
    } as never;
  }

  const call = async (ctx: never, method: string, path: string, body?: BodyInit) =>
    (await handleBoardRoute(path.split("?")[0]!, new Request(`http://x${path}`, { method, ...(body === undefined ? {} : { body }) }), ctx))!;

  /** Send `bytes` in slices of `slice`, as the app does, then restore. */
  async function sendAndRestore(ctx: never, bytes: Uint8Array, slice: number) {
    let id = "";
    for (let at = 0; at < bytes.length; at += slice) {
      const res = await call(ctx, "POST", `/api/backup/upload?offset=${at}${id && `&id=${id}`}`, bytes.slice(at, at + slice) as never);
      expect(res.status).toBe(200);
      id = ((await res.json()) as { id: string }).id;
    }
    return call(ctx, "POST", `/api/backup/restore?upload=${id}`);
  }

  const parts = async (dir: string) => (await readdir(join(dir, BACKUPS_DIR)).catch(() => [])).filter((f) => f.endsWith(".part"));

  const v1: BackupDocument = {
    kind: "collie-board-backup",
    version: 1,
    exportedAt: "2026-08-05T09:41:12.000Z",
    db: { card: [{ id: "restored-1", title: "from the file", status: "backlog", position: 0, created_at: 1, updated_at: 1 }] },
    files: [{ path: "snooze.json", encoding: "utf8", content: '{"until":7}' }],
  };

  test("download, then restore in slices: board and deliverables come back, the net is taken first, no temp file stays", async () => {
    const dir = await tempDir();
    const db = new BoardDb(":memory:");
    const card = db.createCard({ title: "before" });
    const shot = randomBytes(5000);
    await mkdir(join(dir, "deliverables", card.id), { recursive: true });
    await writeFile(join(dir, "deliverables", card.id, "shot.png"), shot);
    const ctx = routeCtx(db, dir);

    const prepared = (await (await call(ctx, "POST", "/api/backup/prepare", JSON.stringify({ client: { "collie:theme": "dark", other: "no" } }))).json()) as { id: string; filename: string; bytes: number };
    if (process.platform !== "win32") {
      const [part] = await parts(dir);
      expect((await stat(join(dir, BACKUPS_DIR, part!))).mode & 0o777).toBe(0o600);
    }
    const res = await call(ctx, "GET", `/api/backup?id=${prepared.id}`);
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="${prepared.filename}"`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes.length).toBe(prepared.bytes);

    db.patchCard(card.id, { title: "after" });
    await writeFile(join(dir, "deliverables", card.id, "shot.png"), "overwritten");
    const restored = await sendAndRestore(ctx, bytes, 1000);
    const body = (await restored.json()) as { safetyBackup: string };

    expect(body).toMatchObject({ ok: true, files: 1, restartRequired: true, client: { "collie:theme": "dark" } });
    expect(db.listCards().map((c) => c.title)).toEqual(["before"]);
    expect((await readFile(join(dir, "deliverables", card.id, "shot.png"))).equals(shot)).toBe(true);
    // The net holds the state a moment earlier, deliverables included, and opens as a backup.
    const net = parsedLines(await readFile(body.safetyBackup, "utf8"));
    expect(titlesIn(net)).toEqual(["after"]);
    expect(net).toContainEqual({ file: `deliverables/${card.id}/shot.png`, data: Buffer.from("overwritten").toString("base64") });
    expect((await openBackup(body.safetyBackup)).ok).toBe(true);
    // The upload is gone; the prepared download stays for a while, so a cut one can resume.
    expect(await parts(dir)).toEqual([`download-${prepared.id}.part`]);
    db.close();
  });

  test("a version 1 backup still restores, sent in slices or as the request's body", async () => {
    for (const how of ["slices", "body"]) {
      const dir = await tempDir();
      const db = new BoardDb(":memory:");
      db.createCard({ title: "what's on the board now" });
      const ctx = routeCtx(db, dir);
      const doc = JSON.stringify({ ...v1, client: { "collie:theme": "light" } }, null, 2);
      const res = how === "slices" ? await sendAndRestore(ctx, Buffer.from(doc), 100) : await call(ctx, "POST", "/api/backup/restore", doc);
      expect(await res.json()).toMatchObject({ ok: true, files: 1, client: { "collie:theme": "light" } });
      expect(db.listCards().map((c) => c.title)).toEqual(["from the file"]);
      expect(await readFile(join(dir, "snooze.json"), "utf8")).toBe('{"until":7}');
      expect(await parts(dir)).toEqual([]);
      db.close();
    }
  });

  test("a truncated file or a forbidden path is refused before anything is written, the net included", async () => {
    const dir = await tempDir();
    const db = new BoardDb(":memory:");
    const card = db.createCard({ title: "still here" });
    const header = '{"kind":"collie-board-backup","version":2,"exportedAt":"x"}\n{"table":"card"}\n';
    const evil = `${header}{"file":"../evil","size":0}\n{"end":{"rows":0,"files":1,"bytes":0,"skipped":[]}}\n`;
    const evilV1 = JSON.stringify({ ...v1, files: [{ path: "../evil", encoding: "utf8", content: "x" }] });
    for (const doc of [header, evil, evilV1, '{"kind":"definitely-not"}']) {
      const res = await sendAndRestore(routeCtx(db, dir), Buffer.from(doc), 40);
      expect(res.status).toBe(400);
      expect(db.listCards().map((c) => c.id)).toEqual([card.id]);
      expect(await readdir(dir)).toEqual([BACKUPS_DIR]);
      expect(await readdir(join(dir, BACKUPS_DIR))).toEqual([]);
    }
    db.close();
  });

  test("a safety backup that fails restores nothing and leaves no partial file", async () => {
    const dir = await tempDir();
    const db = new BoardDb(":memory:");
    db.createCard({ title: "untouched" });
    await writeFile(join(dir, "snooze.json"), '{"until":1}');
    const ctx = routeCtx(db, dir);
    const sent = (await (await call(ctx, "POST", "/api/backup/upload?offset=0", JSON.stringify(v1))).json()) as { id: string };

    // Disk full once the safety file is open and part-written.
    const real = fsp.open;
    const full = spyOn(fsp, "open").mockImplementation((async (path: string, ...rest: [string, number]) => {
      const fh = await real(path, ...rest);
      if (String(path).includes("pre-import-")) {
        fh.appendFile = async () => {
          await fh.write("partial");
          throw new Error("ENOSPC: no space left on device");
        };
      }
      return fh;
    }) as never);
    const res = await call(ctx, "POST", `/api/backup/restore?upload=${sent.id}`);
    full.mockRestore();

    expect(res.status).toBe(500);
    expect(await res.text()).toMatch(/nothing restored.*ENOSPC/);
    expect(db.listCards().map((c) => c.title)).toEqual(["untouched"]);
    expect(await readFile(join(dir, "snooze.json"), "utf8")).toBe('{"until":1}');
    expect(await readdir(join(dir, BACKUPS_DIR))).toEqual([]);
    db.close();
  });

  test("the upload: out-of-order slices refused, an abandoned one erased, a new one replaces the last", async () => {
    const dir = await tempDir();
    const db = new BoardDb(":memory:");
    const ctx = routeCtx(db, dir);
    const start = async () => ((await (await call(ctx, "POST", "/api/backup/upload?offset=0", "abc")).json()) as { id: string }).id;

    const a = await start();
    expect((await call(ctx, "POST", `/api/backup/upload?offset=9&id=${a}`, "x")).status).toBe(409);
    expect((await call(ctx, "POST", "/api/backup/upload?offset=3&id=../../x", "x")).status).toBe(404);
    const b = await start();
    expect(await parts(dir)).toEqual([`upload-${b}.part`]);
    expect((await call(ctx, "POST", `/api/backup/restore?upload=${a}`)).status).toBe(404);
    expect((await call(ctx, "DELETE", `/api/backup/upload?id=${b}`)).status).toBe(200);
    expect(await parts(dir)).toEqual([]);

    // A bridge stopped mid-upload: what it left is swept at the next start, the safety exports stay.
    await start();
    await writeFile(join(dir, BACKUPS_DIR, "pre-import-x.json"), "{}");
    await sweepBackupParts(dir);
    expect(await readdir(join(dir, BACKUPS_DIR))).toEqual(["pre-import-x.json"]);
    db.close();
  });

  test("every route takes the write gate", async () => {
    const dir = await tempDir();
    const db = new BoardDb(":memory:");
    const ctx = routeCtx(db, dir, new Response("no", { status: 403 }));
    for (const [method, path] of [["GET", "/api/backup"], ["GET", "/api/backup/size"], ["POST", "/api/backup/prepare"], ["POST", "/api/backup/upload?offset=0"], ["DELETE", "/api/backup/upload?id=x"], ["POST", "/api/backup/restore"]] as const) {
      expect((await call(ctx, method, path, method === "POST" ? "{}" : undefined)).status).toBe(403);
    }
    expect(await readdir(dir)).toEqual([]);
    db.close();
  });

  test("the size to expect, deliverables apart", async () => {
    const dir = await tempDir();
    await mkdir(join(dir, "deliverables", "c"), { recursive: true });
    await writeFile(join(dir, "deliverables", "c", "a.bin"), Buffer.alloc(3000));
    const db = new BoardDb(":memory:");
    expect(await (await call(routeCtx(db, dir), "GET", "/api/backup/size")).json()).toEqual({ bytes: 4000, deliverables: 3000 });
    db.close();
  });
});

test("over real HTTP: the size is announced and a cut download resumes", async () => {
  const server = startTestServer();
  try {
    server.board.createCard({ title: "served" });
    const { id, bytes } = (await (await fetch(`${server.url}/api/backup/prepare`, { method: "POST", body: "{}" })).json()) as { id: string; bytes: number };
    const whole = await fetch(`${server.url}/api/backup?id=${id}`);
    expect(whole.headers.get("content-length")).toBe(String(bytes));
    const text = await whole.text();
    const rest = await fetch(`${server.url}/api/backup?id=${id}`, { headers: { range: "bytes=100-" } });
    expect([rest.status, await rest.text()]).toEqual([206, text.slice(100)]);
    // Without preparing first, as a script would.
    expect((await (await fetch(`${server.url}/api/backup`)).text()).startsWith('{"kind":"collie-board-backup","version":2')).toBe(true);
    const foreign = await fetch(`${server.url}/api/backup/upload?offset=0`, { method: "POST", body: "x", headers: { origin: "http://evil.example" } });
    expect(foreign.status).toBe(403);
  } finally {
    server.stop();
  }
});

describe("safety export", () => {
  test("names each one after its instant, so imports don't overwrite each other's net", async () => {
    const dir = await tempDir();
    const db = new BoardDb(":memory:");

    await writeSafetyBackup(db, dir, 1_700_000_000_000);
    await writeSafetyBackup(db, dir, 1_700_000_060_000);
    db.close();

    expect((await readdir(join(dir, BACKUPS_DIR))).sort()).toEqual([
      "pre-import-2023-11-14T22-13-20-000Z.json",
      "pre-import-2023-11-14T22-14-20-000Z.json",
    ]);
  });
});
