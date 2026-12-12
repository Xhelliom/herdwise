import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitFreeEnv } from "../scripts/test-env.ts";

import type { BoardContext } from "./board-routes.ts";
import { BoardDb } from "./db.ts";
import { MAX_DELIVERABLE_BYTES } from "./deliverables.ts";
import { handleDocsRoute } from "./docs.ts";

// GET /api/docs/image — an image of the default branch's tree, by repo-relative path (ADR 0079).

function sh(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", ...args], { cwd, env: gitFreeEnv });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
}

// Bytes that are not UTF-8: a text round trip would mangle them.
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe, 0x80]);

const db = new BoardDb(":memory:");
const dir = mkdtempSync(join(tmpdir(), "docs-image-"));
sh(dir, "init", "-q", "-b", "main");
sh(dir, "config", "user.email", "t@t");
sh(dir, "config", "user.name", "t");
sh(dir, "config", "commit.gpgsign", "false");
mkdirSync(join(dir, "docs/img"), { recursive: true });
for (const name of ["a.png", "b.jpg", "c.JPEG", "d.gif", "e.webp", "vue d'été.png"]) writeFileSync(join(dir, "docs/img", name), PNG);
for (const name of ["x.svg", "x.html", "x.md", "x.png.svg"]) writeFileSync(join(dir, "docs/img", name), "<svg onload='alert(1)'/>");
writeFileSync(join(dir, "docs/img/big.png"), new Uint8Array(MAX_DELIVERABLE_BYTES + 1));
symlinkSync("/etc/passwd", join(dir, "docs/img/link.png"));
sh(dir, "add", "-A");
sh(dir, "commit", "-qm", "init");
// The working copy differs from the tree: neither of these may ever be served.
writeFileSync(join(dir, "docs/img/a.png"), "edited, not committed");
writeFileSync(join(dir, "docs/img/dirty.png"), PNG);
db.setRepoListed(dir, true);

const context = (guard: () => Response | null) =>
  ({
    db,
    engine: { current: () => ({ agents: [], shellPanes: [], workspaces: [], tabs: [] }) },
    cfg: { boardRepoRoots: [join(tmpdir(), "no-scan-root")] },
    guard,
    json: (data: unknown, status = 200) => Response.json(data, { status }),
    text: (body: string, status: number) => new Response(body, { status }),
  }) as unknown as BoardContext;

/** `rawPath` goes into the URL as written, so a test chooses its own escapes. */
const get = (rawPath: string, init: RequestInit = {}, guard: () => Response | null = () => null, repo = dir) =>
  handleDocsRoute("/api/docs/image", new Request(`http://h/api/docs/image?repo=${encodeURIComponent(repo)}&path=${rawPath}`, init), context(guard)) as Promise<Response>;

describe("GET /api/docs/image", () => {
  test("serves the committed bytes, not the working copy's", async () => {
    const res = await get("docs/img/a.png");
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
    expect((await get("docs/img/dirty.png")).status).toBe(404);
    expect((await get(encodeURIComponent("docs/img/vue d'été.png"))).status).toBe(200);
  });

  test.each([
    ["a.png", "image/png"],
    ["b.jpg", "image/jpeg"],
    ["c.JPEG", "image/jpeg"],
    ["d.gif", "image/gif"],
    ["e.webp", "image/webp"],
  ])("%s goes out as %s, from its extension", async (name, mime) => {
    expect((await get(`docs/img/${name}`)).headers.get("content-type")).toBe(mime);
  });

  test.each(["x.svg", "x.png.svg", "x.html", "x.md", "constructor", "x"])("refuses %s: 415", async (name) => {
    expect((await get(`docs/img/${name}`)).status).toBe(415);
  });

  test.each([
    "../../etc/passwd",
    "../x.png",
    "docs/../../x.png",
    "docs/%2e%2e/%2e%2e/x.png",
    "%2e%2e%2f%2e%2e%2fetc%2fpasswd",
    "/etc/passwd",
    "/etc/x.png",
    "..%5cx.png",
    "docs%5cimg%5ca.png",
    "docs/img/a.png%00.png",
    "-x.png",
    "",
  ])("refuses the path %j: 400", async (path) => {
    expect((await get(path)).status).toBe(400);
  });

  test("a double-escaped climb, a symlink and a folder are just absent", async () => {
    for (const path of ["%252e%252e/x.png", "docs/img/link.png", "docs/absent.png"]) expect((await get(path)).status).toBe(404);
  });

  test("the deliverables' headers, and a 304 on the same etag", async () => {
    const res = await get("docs/img/a.png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("private, no-cache");
    const etag = res.headers.get("etag")!;
    expect(etag).toMatch(/^"[0-9a-f]+"$/);
    const again = await get("docs/img/a.png", { headers: { "if-none-match": etag } });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
  });

  test("past 25 MB: 413", async () => {
    expect((await get("docs/img/big.png")).status).toBe(413);
  });

  test("the docs routes' own barriers: guard first, then a repo the board knows, GET only", async () => {
    expect((await get("docs/img/a.png", {}, () => new Response("no", { status: 403 }))).status).toBe(403);
    const unknown = mkdtempSync(join(tmpdir(), "docs-image-unknown-"));
    sh(unknown, "init", "-q", "-b", "main");
    expect((await get("docs/img/a.png", {}, undefined, unknown)).status).toBe(403);
    expect((await get("docs/img/a.png", { method: "POST" })).status).toBe(405);
  });
});
