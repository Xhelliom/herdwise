import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { handleMachineNameRoute, loadShortName, renameManifest } from "./machine-name.ts";

const dirs: string[] = [];
afterAll(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
});
const tmp = async () => {
  const d = await mkdtemp(join(tmpdir(), "herdwise-name-"));
  dirs.push(d);
  return d;
};

const call = (stateDir: string, method: string, body?: unknown, headers: Record<string, string> = {}) =>
  handleMachineNameRoute("/api/machine-name", new Request("http://x/api/machine-name", { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), {
    stateDir,
    guard: () => null,
    audit: () => {},
    json: (data, status) => Response.json(data, { status }),
    text: (b, status) => new Response(b, { status }),
  }) as Promise<Response>;

describe("/api/machine-name", () => {
  test("sets, trims, survives a reread, and erases", async () => {
    const dir = await tmp();
    expect(await (await call(dir, "GET")).json()).toEqual({ shortName: "" });
    expect((await call(dir, "POST", { shortName: "  Atelier " })).status).toBe(200);
    expect(await loadShortName(dir)).toBe("Atelier"); // read from disk: what a restart sees
    expect((await call(dir, "POST", { shortName: "" })).status).toBe(200);
    expect(await loadShortName(dir)).toBe("");
  });

  test("12 characters at most, no control character, a string only", async () => {
    const dir = await tmp();
    for (const shortName of ["a".repeat(13), "a\nb", "a\u0007", 3, null]) expect((await call(dir, "POST", { shortName })).status).toBe(400);
    expect((await call(dir, "POST", { shortName: "🦊".repeat(12) })).status).toBe(200);
  });

  test("an agent pane may read it, not write it", async () => {
    const dir = await tmp();
    const pane = { "x-herdwise-pane": "w1:p1" };
    expect((await call(dir, "POST", { shortName: "Atelier" }, pane)).status).toBe(403);
    expect(await loadShortName(dir)).toBe("");
    expect((await call(dir, "GET", undefined, pane)).status).toBe(200);
  });

  test("another path is not ours", async () => {
    expect(await handleMachineNameRoute("/api/peers", new Request("http://x/api/peers"), {} as never)).toBeNull();
  });
});

describe("renameManifest", () => {
  const manifest = { name: "Herdwise", short_name: "Herdwise", id: "/", start_url: "/", scope: "/" };
  const res = () => new Response(JSON.stringify(manifest), { headers: { "content-type": "application/manifest+json; charset=utf-8", "cache-control": "no-cache" } });

  test("changes the two names and nothing else", async () => {
    const out = await renameManifest(res(), "Atelier");
    expect(await out.json()).toEqual({ ...manifest, name: "Herdwise Atelier", short_name: "Herdwise Atelier" });
    expect(out.headers.get("content-type")).toBe("application/manifest+json; charset=utf-8");
    expect(out.headers.get("cache-control")).toBe("no-cache");
  });

  test("without a name, the very same response", async () => {
    const r = res();
    expect(await renameManifest(r, "")).toBe(r);
  });

  test("an unbuilt front stays a 404", async () => {
    const r = new Response("not found", { status: 404 });
    expect(await renameManifest(r, "Atelier")).toBe(r);
  });
});
