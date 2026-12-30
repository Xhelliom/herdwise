import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DOGS, handleMachineNameRoute, loadMachine, machineHtml, machineManifest } from "./machine-name.ts";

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
    expect(await (await call(dir, "GET")).json()).toEqual({ shortName: "", icon: "kelpie" });
    expect((await call(dir, "POST", { shortName: "  Atelier " })).status).toBe(200);
    expect((await loadMachine(dir)).shortName).toBe("Atelier"); // read from disk: what a restart sees
    expect((await call(dir, "POST", { shortName: "" })).status).toBe(200);
    expect((await loadMachine(dir)).shortName).toBe("");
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
    expect((await loadMachine(dir)).shortName).toBe("");
    expect((await call(dir, "GET", undefined, pane)).status).toBe(200);
  });

  test("the dog: kept with the name, each written without losing the other, from a closed list", async () => {
    const dir = await tmp();
    expect((await call(dir, "POST", { shortName: "Atelier", icon: "corgi" })).status).toBe(200);
    expect(await loadMachine(dir)).toEqual({ shortName: "Atelier", icon: "corgi" });
    await call(dir, "POST", { shortName: "Salon" });
    await call(dir, "POST", { icon: "bobtail" });
    expect(await loadMachine(dir)).toEqual({ shortName: "Salon", icon: "bobtail" });
    for (const icon of ["poodle", "../x", "", 3, null, "toString"]) expect((await call(dir, "POST", { icon })).status).toBe(400);
    expect((await call(dir, "POST", {})).status).toBe(400);
    expect((await call(dir, "POST", { icon: "corgi" }, { "x-herdwise-pane": "w1:p1" })).status).toBe(403);
    expect(await loadMachine(dir)).toEqual({ shortName: "Salon", icon: "bobtail" });
  });

  test("a file from before the dogs, or with an unknown one, is a kelpie", async () => {
    const dir = await tmp();
    for (const saved of ['{"shortName":"Atelier"}', '{"shortName":"Atelier","icon":"../x"}']) {
      await Bun.write(join(dir, "machine-name.json"), saved);
      expect(await loadMachine(dir)).toEqual({ shortName: "Atelier", icon: "kelpie" });
    }
  });

  test("another path is not ours", async () => {
    expect(await handleMachineNameRoute("/api/peers", new Request("http://x/api/peers"), {} as never)).toBeNull();
  });
});

const KELPIE = { shortName: "", icon: "kelpie" } as const;

describe("machineManifest", () => {
  const icons = [{ src: "/web-app-manifest-512x512.png", purpose: "any maskable" }, { src: "/icon-monochrome-512x512.png", purpose: "monochrome" }];
  const manifest = { name: "Herdwise", short_name: "Herdwise", id: "/", start_url: "/", scope: "/", icons };
  const res = () => new Response(JSON.stringify(manifest), { headers: { "content-type": "application/manifest+json; charset=utf-8", "cache-control": "no-cache" } });

  test("a name changes the two names and nothing else", async () => {
    const out = await machineManifest(res(), { ...KELPIE, shortName: "Atelier" });
    expect(await out.json()).toEqual({ ...manifest, name: "Herdwise Atelier", short_name: "Herdwise Atelier" });
    expect(out.headers.get("content-type")).toBe("application/manifest+json; charset=utf-8");
    expect(out.headers.get("cache-control")).toBe("no-cache");
  });

  test("a dog changes the icons' addresses and nothing else, the id least of all", async () => {
    const out = await machineManifest(res(), { shortName: "", icon: "corgi" });
    expect(await out.json()).toEqual({
      ...manifest,
      icons: [{ ...icons[0], src: "/icons/corgi/web-app-manifest-512x512.png" }, { ...icons[1], src: "/icons/corgi/icon-monochrome-512x512.png" }],
    });
  });

  test("without either, the very same response", async () => {
    const r = res();
    expect(await machineManifest(r, KELPIE)).toBe(r);
  });

  test("an unbuilt front stays a 404", async () => {
    const r = new Response("not found", { status: 404 });
    expect(await machineManifest(r, { shortName: "Atelier", icon: "corgi" })).toBe(r);
  });
});

describe("machineHtml", () => {
  const html = readFileSync(join(import.meta.dir, "../web/index.html"), "utf8");
  const page = () => new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": "x" } });

  test("the tab's and iOS's icons follow the dog; the gallop stays the kelpie's", async () => {
    const out = await machineHtml(page(), "bouvier");
    expect(out.headers.get("content-security-policy")).toBe("x");
    const text = await out.text();
    const links = [...text.matchAll(/<link rel="(?:icon|shortcut icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)].map((m) => m[1]!);
    expect(links).toEqual(["favicon-96x96.png", "favicon.svg", "favicon.ico", "apple-touch-icon.png"].map((f) => `/icons/bouvier/${f}`));
    expect(text).toContain("/kelpie-gallop.png");
  });

  test("the kelpie's page is the very same response, and so is anything but a page", async () => {
    const r = page();
    expect(await machineHtml(r, "kelpie")).toBe(r);
    const css = new Response("a{}", { headers: { "content-type": "text/css" } });
    expect(await machineHtml(css, "corgi")).toBe(css);
  });
});

test("every dog has every file the bridge can point at", () => {
  const files = ["web-app-manifest-192x192.png", "web-app-manifest-512x512.png", "icon-monochrome-512x512.png", "favicon-96x96.png", "favicon.svg", "favicon.ico", "apple-touch-icon.png"];
  for (const dog of DOGS) for (const f of files) expect([dog, f, existsSync(join(import.meta.dir, "../web/public", dog === "kelpie" ? "" : `icons/${dog}`, f))]).toEqual([dog, f, true]);
});
