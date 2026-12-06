// Records what the real UI reads from the seeded demo bridge, dressed like the film (data.mjs), into
// the playable demo's fixtures — every GET under /api, keyed by path and query.
//   node record.mjs   (after seed.mjs, bridge still running)
import { writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { install } from "./mocks.mjs";
import { BASE, ORCH, REPO, base, machines, q, thread } from "./data.mjs";

const OUT = new URL("../../../web/src/demo/fixtures.json", import.meta.url);
// The throwaway HOME the bridge ran in: every path under it becomes the demo's own.
const HOME = REPO.replace(/\/git\/tidewatch$/, "");
const DEMO_HOME = "/home/demo";
const scrub = (s) => s.replaceAll(HOME, DEMO_HOME).replaceAll(encodeURIComponent(HOME), encodeURIComponent(DEMO_HOME));

const recorded = {};
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome-stable" });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-US" });
const page = await ctx.newPage();
await install(page, { ...base, ...machines, ...thread });
page.on("response", async (res) => {
  const u = new URL(res.url());
  if (res.request().method() !== "GET" || !u.pathname.startsWith("/api/") || !res.ok()) return;
  try {
    recorded[scrub(decodeURIComponent(u.pathname) + u.search)] = JSON.parse(scrub(await res.text()));
  } catch {}
});

const visit = async (path) => {
  await page.goto(BASE + path);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(1500);
};
for (const p of ["/", "/board", `/board/project${q}`, `/board/roadmap${q}`, `/board/thread${q}`, `/board/settings${q}`, "/spaces", "/settings", `/pane/${ORCH}`])
  await visit(p);
await visit(`/board/project${q}`);
await page.getByRole("button", { name: "Open the orchestrator chat" }).click({ timeout: 3000 }).catch(() => {}); // the phone layout only
await page.waitForTimeout(1500);
const { cards } = recorded["/api/cards"] ?? (await (await fetch(`${BASE}/api/cards`)).json());
for (const c of cards) await visit(`/card/${c.id}`);

await browser.close();
const keys = Object.keys(recorded).sort();
writeFileSync(OUT, JSON.stringify({ recordedAt: Date.now(), responses: Object.fromEntries(keys.map((k) => [k, recorded[k]])) }, null, 1) + "\n");
console.log("recorded", keys.length, "responses");
