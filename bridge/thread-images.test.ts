import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { canSymlink, gitFreeEnv } from "../scripts/test-env.ts";

import { handleBoardRoute, type BoardContext } from "./board-routes.ts";
import { COMMENT_EVENT } from "./comments.ts";
import { BoardDb, PROJECT_COMMENT_EVENT, projectThreadKey } from "./db.ts";
import { MAX_DELIVERABLE_BYTES } from "./deliverables.ts";
import { MentionWaker, recordMentionTold, mentionOwed } from "./mention-wake.ts";
import { threadImageFile, threadImageFiles } from "./thread-images.ts";
import { sweepUploads } from "./uploads.ts";

// POST|GET /api/project/images — the pictures of a card's or a project's thread, kept by content.

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe, 0x80]);
const stateDir = mkdtempSync(join(tmpdir(), "thread-images-state-"));
const repo = mkdtempSync(join(tmpdir(), "thread-images-repo-"));
const stranger = mkdtempSync(join(tmpdir(), "thread-images-other-"));
for (const dir of [repo, stranger]) Bun.spawnSync(["git", "init", "-q"], { cwd: dir, env: gitFreeEnv });
const db = new BoardDb(":memory:");
db.setRepoListed(repo, true);
afterAll(() => [stateDir, repo, stranger].forEach((d) => rmSync(d, { recursive: true, force: true })));

const call = (path: string, init?: RequestInit, denied: string | null = null) =>
  handleBoardRoute(new URL(`http://x${path}`).pathname, new Request(`http://x${path}`, init), {
    db,
    engine: { current: () => ({ agents: [], shellPanes: [], workspaces: [], tabs: [] }) },
    cfg: { stateDir, boardRepoRoots: [join(stateDir, "no-scan-root")] },
    guard: (level: string) => (level === denied ? new Response("forbidden", { status: 403 }) : null),
    json: (data: unknown, status = 200) => Response.json(data, { status }),
    text: (body: string, status: number) => new Response(body, { status }),
    audit: { record: () => {} },
    session: "s",
    device: null,
  } as unknown as BoardContext) as Promise<Response>;
const q = (r: string) => `repo=${encodeURIComponent(r)}`;
const send = (name: string, body: BodyInit = PNG, r = repo, denied?: string) =>
  call(`/api/project/images?${q(r)}&name=${encodeURIComponent(name)}`, { method: "POST", body }, denied);
const read = (url: string, r = repo, denied?: string) => call(`${url}?${q(r)}`, undefined, denied);

test("an image is kept once, under its content's hash, and read back with the deliverables' headers", async () => {
  const res = await send("capture d'écran.PNG");
  expect(res.status).toBe(201);
  const { url } = (await res.json()) as { url: string };
  expect(url).toMatch(/^\/api\/project\/images\/[0-9a-f]{64}\.png$/);
  expect(((await (await send("autre.png")).json()) as { url: string }).url).toBe(url);
  expect(readdirSync(dirname(threadImageFile(stateDir, repo, url.split("/").pop()!)!))).toHaveLength(1);

  const got = await read(url);
  expect(got.status).toBe(200);
  expect(new Uint8Array(await got.arrayBuffer())).toEqual(PNG);
  expect(got.headers.get("content-type")).toBe("image/png");
  expect(got.headers.get("x-content-type-options")).toBe("nosniff");
});

test("jpeg and jpg are one file", async () => {
  const urls = await Promise.all(["a.jpeg", "b.jpg"].map(async (n) => ((await (await send(n)).json()) as { url: string }).url));
  expect(urls[0]).toBe(urls[1]!);
  expect(urls[0]).toEndWith(".jpg");
});

test("the 48 h sweep of the uploads leaves it alone", async () => {
  const { url } = (await (await send("a.png")).json()) as { url: string };
  await sweepUploads(join(stateDir, "uploads"), 0, Date.now() + 1e9);
  expect((await read(url)).status).toBe(200);
});

test("refused on send: svg and any other type, empty, too large, unknown repo, no right to write", async () => {
  for (const name of ["x.svg", "x.svg+xml", "x.png.svg", "x.html", "x.heic", "x", ""]) expect((await send(name)).status).toBe(415);
  expect((await send("a.png", new Uint8Array())).status).toBe(400);
  expect((await send("a.png", new Uint8Array(MAX_DELIVERABLE_BYTES + 1))).status).toBe(413);
  expect((await send("a.png", PNG, stranger)).status).toBe(403);
  expect((await send("a.png", PNG, "relative")).status).toBe(400);
  expect((await send("a.png", PNG, repo, "write")).status).toBe(403);
  expect(threadImageFile(stateDir, stranger, `${"a".repeat(64)}.png`)).toBeNull();
});

test("refused on read: a traversal, a free name, another repo, no repo, no right to read", async () => {
  const { url } = (await (await send("a.png")).json()) as { url: string };
  const hash = "a".repeat(64);
  for (const name of ["..%2F..%2Fboard.db", "%2e%2e%2fa.png", "photo.png", `${hash}.svg`, `${hash}.png%2F..`, `${hash.toUpperCase()}.png`, "%zz", `${hash}.png`])
    expect((await read(`/api/project/images/${name}`)).status).toBe(404);
  expect((await read(url, stranger)).status).toBe(404);
  expect((await call(url)).status).toBe(400);
  expect((await read(url, repo, "read")).status).toBe(403);
  expect((await call(`${url}?${q(repo)}`, { method: "DELETE" })).status).toBe(405);
});

test.if(canSymlink)("a symlink planted in the store serves nothing", async () => {
  const { url } = (await (await send("a.png")).json()) as { url: string };
  const dir = dirname(threadImageFile(stateDir, repo, url.split("/").pop()!)!);
  writeFileSync(join(stateDir, "secret"), "secret");
  const name = `${"b".repeat(64)}.png`;
  symlinkSync(join(stateDir, "secret"), join(dir, name));
  expect((await read(`/api/project/images/${name}`)).status).toBe(404);
});

test("@agent and @orchestrateur are told the local path of the images, one absent here left out", async () => {
  const { url } = (await (await send("a.png")).json()) as { url: string };
  const file = threadImageFile(stateDir, repo, url.split("/").pop()!)!;
  expect(existsSync(file)).toBe(true);
  const absent = `/api/project/images/${"c".repeat(64)}.png`;
  const text = `regarde ![vue](${url}) ![pas là](${absent}) @agent @orchestrateur`;
  const payload = { by: "bob", as: "person", text, mentions: ["agent", "orchestrateur"] };
  const card = db.createCard({ title: "c", repoPath: repo });
  db.openSession({ cardId: card.id, paneId: "p1" });
  db.recordEvent(card.id, COMMENT_EVENT, payload);
  db.recordEvent(projectThreadKey(repo), PROJECT_COMMENT_EVENT, payload);

  const sent: Record<string, string> = {};
  const waker = new MentionWaker(db, {} as never, stateDir, () => 10_000, async (_h, pane, t) => ((sent[pane] = t), true));
  const agents = [{ paneId: "p1", status: "idle" }, { paneId: "o1", status: "idle", workspaceLabel: `orchestrator-${repo.split(/[/\\]/).pop()}`, cwd: repo }];
  waker.update({ bridge: "connected", agents } as never);
  await Bun.sleep(0);
  for (const pane of ["p1", "o1"]) {
    expect(sent[pane]).toContain(file);
    expect(sent[pane]).not.toContain("c".repeat(64));
  }
});

test("an image sent before the mention is covered by its notice; one already told is not repeated", () => {
  const card = db.createCard({ title: "d", repoPath: repo });
  const say = (text: string, mentions: string[] = []) => db.recordEvent(card.id, COMMENT_EVENT, { by: "bob", as: "person", text, mentions });
  const name = `${"d".repeat(64)}.png`;
  say(`![vue](/api/project/images/${name})`);
  say("@agent regarde", ["agent"]);
  const due = mentionOwed(db, card.id)!;
  expect(due.images).toEqual([name]);
  recordMentionTold(db, card.id, due);
  say("@agent encore", ["agent"]);
  expect(mentionOwed(db, card.id)!.images).toBeUndefined();
  expect(threadImageFiles(stateDir, repo, [name])).toEqual([]);
  expect(threadImageFiles(stateDir, null, [name])).toEqual([]);
});
