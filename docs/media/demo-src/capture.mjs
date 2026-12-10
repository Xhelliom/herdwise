// Shoots the real UI, served by a seeded demo bridge (seed.mjs), into shots/.
//   node capture.mjs            every scene
//   node capture.mjs live       one scene
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { fakeLiveCall, install, liveEvent } from "./mocks.mjs";
import { BASE, base, machines, q, thread } from "./data.mjs";

const PHONE = { width: 412, height: 892 };
const DESK = { width: 1440, height: 900 };

const scenes = {
  orchestrator: {
    path: `/board/project${q}`,
    async run(page, shot) {
      await page.getByRole("button", { name: "Open the orchestrator chat" }).click();
      await page.waitForTimeout(900);
      await shot("1-orchestrator");
    },
  },
  project: {
    path: `/board/project${q}`,
    async run(page, shot) {
      await shot("2-project");
      await page.goto(`${BASE}/board/roadmap${q}`);
      await page.waitForTimeout(1200);
      await shot("2-roadmap");
    },
  },
  autonomy: {
    path: `/board/settings${q}#project-autonomy`,
    overrides: {
      "GET /api/orchestrator/autonomy": { autonomy: { enabled: true, maxChain: null, stopOnRed: true, chained: 1, armed: true, startWhenIdle: true, maxRounds: 3, maxLots: 3 } },
    },
    run: (page, shot) => shot("4-autonomy"),
  },
  lots: {
    path: `/board/project${q}`,
    async run(page, shot) {
      await page.getByText("The phase's lots, in order").evaluate((el) => el.scrollIntoView({ block: "start" }));
      await page.mouse.move(200, 500);
      await page.mouse.wheel(0, -230); // back up to the phase's ring, clear of the sticky header
      await page.waitForTimeout(500);
      await shot("5-lots");
    },
  },
  board: {
    path: "/board",
    viewport: DESK,
    run: (page, shot) => shot("board-desk"),
  },
  collab: {
    path: `/board/thread${q}`,
    overrides: thread,
    run: (page, shot) => shot("6-collab"),
  },
  machines: {
    path: "/spaces",
    viewport: DESK,
    overrides: machines,
    run: (page, shot) => shot("7-machines"),
  },
  live: {
    path: `/board/project${q}`,
    async run(page, shot) {
      await page.getByRole("button", { name: "Open the orchestrator chat" }).click();
      await page.getByRole("button", { name: "Talk live" }).click();
      await page.waitForFunction(() => window.__live?.onmessage);
      await liveEvent(page, { type: "session.started" });
      const lines = [
        ["input", "Where are we on offline mode?"],
        ["output", "Storage is merged. Sync is running: two cards in progress, one waiting for your answer on the surge data."],
        ["input", "Use the national feed. And launch Polish after."],
        ["output", "Done — the agent has your answer, and Polish is queued."],
      ];
      let n = 0;
      for (const [side, text] of lines) {
        await liveEvent(page, { type: `session.${side}_transcript.delta`, delta: text });
        await page.waitForTimeout(400);
        await shot(`3-live-${++n}`);
      }
    },
  },
};

mkdirSync(new URL("./shots/", import.meta.url), { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? "/usr/bin/google-chrome-stable",
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
for (const [name, scene] of Object.entries(scenes)) {
  if (process.argv[2] && process.argv[2] !== name) continue;
  const ctx = await browser.newContext({ viewport: scene.viewport ?? PHONE, deviceScaleFactor: 2, locale: "en-US", colorScheme: "dark", permissions: ["microphone"] });
  const page = await ctx.newPage();
  await fakeLiveCall(page);
  await install(page, { ...base, ...scene.overrides });
  await page.goto(BASE + scene.path);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(800);
  await scene.run(page, (file) => page.screenshot({ path: new URL(`./shots/${file}.png`, import.meta.url).pathname }));
  await ctx.close();
  console.log("shot", name);
}
await browser.close();
