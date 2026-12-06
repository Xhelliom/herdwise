// What the recorded fixtures leave empty, invented to match the same tidewatch project: the agents'
// conversations, the recette, the bell's history, the Documents page and one published image. Pure data
// plus the little logic that keeps a verdict / a reply / a "read" in memory (handlers.ts wires it in).
// No real name, no real path, nothing fetched.

type Json = Record<string, unknown>;
const MIN = 60_000;
const REPO = "/home/you/git/tidewatch";

export const TIDE_PNG = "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";
export const TIDE_NAME = "tide-curve-phone.png";
const CURVE = "1fa58653-c998-441b-8ac2-6a4b4e654b57";
const SHELL = "32da9b47-adf1-4277-ae87-eceaa25a1ef6";
const CACHE = "b8cf4c18-cd1d-41aa-a038-ea09528b9ab7";
const SEARCH = "309b322e-64ac-4575-9c81-e3925b3f1616";
const IMPORT = "785fcf6a-240b-4a9b-8b18-f2def44f1db8";
const SYNC = "987ec771-a7e6-433f-9339-1e12439a520f";
const BANNER = "dada73ba-2791-4dbd-ac3c-36757b473c7a";
const SURGE = "1ec75a54-0666-4bf6-a69d-6c0dd7c5bda4";
const MAYA = "maya@example.com";

// ---- conversations -------------------------------------------------------------------------------
const text = (role: "user" | "assistant", s: string, ago: number, now: number, i: number) => ({
  uuid: `d${i}`, ts: new Date(now - ago * MIN).toISOString(), role, parts: [{ kind: "text", text: s }],
});
const tool = (name: string, summary: string, result: string, ago: number, now: number, i: number) => ({
  uuid: `d${i}`, ts: new Date(now - ago * MIN).toISOString(), role: "assistant",
  parts: [{ kind: "tool", name, summary, result: { text: result } }],
});

/** One conversation per live pane (the orchestrator's is the fixtures' four turns, continued). */
export function paneThreads(now: number): Record<string, Json[]> {
  return {
    "w1:p1": [
      text("user", "We ship offline mode this month. What's the plan?", 55, now, 1),
      text("assistant", "Here is how I'd cut it:\n\n- **Storage** — cache seven days of tide tables, offline app shell\n- **Sync** — sync queue, offline banner, storm surge source, day swipe\n- **Polish** — night palette, PDF export\n\nStorage and Sync don't wait on the design work, so they can start now. I filed the eight cards in the phase **Offline first** and updated the roadmap.", 54, now, 2),
      text("user", "Good. Launch Sync when Storage is merged.", 53, now, 3),
      tool("project_status", "Offline first — Storage", "Storage: 4 of 4 delivered, both PRs green", 20, now, 4),
      text("assistant", "Storage is merged — both PRs green. **Sync** is running: three agents, each in its own worktree. I'll call you if one gets stuck.", 19, now, 5),
      text("assistant", "One decision for you: the **Storm surge** agent can't pick a feed.\n\n- **National** — covers every station we list, one key, 15-minute refresh\n- **Harbour** — more precise, but only 6 of our 14 stations\n\nI'd go national and add the harbour feed later as an override. Your call.", 6, now, 6),
    ],
    "w1:p2": [
      text("user", "Queue the edits made offline and replay them when the connection is back.", 38, now, 1),
      text("assistant", "Understood. I'll store each edit in IndexedDB with a sequence number, then replay them in order. Let me look at how saved spots are written today.", 37, now, 2),
      tool("Read", "src/spots/store.ts", "export async function saveSpot(spot: Spot) {\n  await db.put('spots', spot);\n  return api.put(`/spots/${spot.id}`, spot);\n}", 36, now, 3),
      text("assistant", "`saveSpot` writes to the API directly, so an edit made offline is lost. I'll route it through a queue. One question: when the same spot was edited on two devices, **which edit wins**?\n\n- **Last write wins** — simplest, may drop an edit\n- **Ask the user** — safe, but needs a conflict screen", 30, now, 4),
      text("user", "Last write wins for now, we'll add the screen later.", 28, now, 5),
      tool("Edit", "src/spots/queue.ts (new)", "Created src/spots/queue.ts — 64 lines", 20, now, 6),
      text("assistant", "Done: edits are queued with a timestamp and replayed oldest first. The test `replays queued edits in order` passes. I'm now replaying them against the API.", 7, now, 7),
    ],
    "w1:p3": [
      text("user", "Show a banner when the app goes offline, with a Retry button.", 25, now, 1),
      tool("Read", "src/shell/network.ts", "export const online = () => navigator.onLine;", 24, now, 2),
      text("assistant", "The banner is in. `navigator.onLine` is unreliable on a boat tablet (it says online behind a dead Wi-Fi), so I ping the API every 10 seconds instead. I'm wiring **Retry** to the sync queue.", 5, now, 3),
    ],
    "w1:p4": [
      text("user", "Pick the data source for storm surge and wire it in.", 14, now, 1),
      tool("WebFetch", "national tide service — API docs", "Surge forecast: 14 stations, 15-minute refresh, key required (free tier: 1000 req/day)", 12, now, 2),
      text("assistant", "I found two candidates.\n\n- **National** — all 14 stations, 15-minute refresh, one key\n- **Harbour** — 6 stations, 5-minute refresh, no key\n\nWhich surge feed do we trust: national or harbour? I'm blocked until you decide.", 2, now, 3),
    ],
  };
}

// ---- recette -------------------------------------------------------------------------------------
const step = (id: string, text: string, expected: string, shot?: string) => ({ id, text, expected, ...(shot ? { shot } : {}) });
const verdict = (status: string, ago: number, now: number, note?: string) => ({ status, by: MAYA, at: now - ago * MIN, ...(note ? { note } : {}) });

/** Gives the delivered demo cards a manual test: some to try, one OK, one KO with its note. */
export function seedRecette(cards: Json[], now: number): void {
  const set = (id: string, patch: Json) => Object.assign(cards.find((c) => c.id === id) ?? {}, patch);
  set(CURVE, {
    capability: "Read the tide of the day as a curve", usageGroup: "Plan a passage",
    manualChecks: [step("s1", "Open a station, see today's curve", "The curve shows high and low tides", TIDE_NAME), step("s2", "Tap the curve at 14:00", "The height and time appear")],
    checkVerdicts: {},
  });
  set(SHELL, {
    capability: "Open the app with no network", usageGroup: "Work offline",
    manualChecks: [step("s1", "Switch to airplane mode, then open the app", "The shell opens, no white screen"), step("s2", "Reload the page offline", "It still opens")],
    checkVerdicts: { s1: verdict("ok", 90, now), s2: verdict("ok", 88, now) },
  });
  set(CACHE, {
    capability: "See saved stations without a connection", usageGroup: "Work offline",
    manualChecks: [step("s1", "Open a saved station offline", "Seven days of tides are there"), step("s2", "Go to day 8 offline", "A message says the data is not saved")],
    checkVerdicts: { s1: verdict("ok", 60, now), s2: verdict("ko", 58, now, "Blank screen instead of the message") },
  });
  set(SEARCH, {
    capability: "Find a station by name", usageGroup: "Plan a passage",
    manualChecks: [step("s1", "Type « Saint » in the search", "Matching stations appear as you type"), step("s2", "Clear the field", "The full list comes back"), step("s3", "Search a name with an accent", "It still finds the station")],
    checkVerdicts: { s1: verdict("ok", 30, now) },
  });
  set(IMPORT, { capability: "Load the harbour stations list", usageGroup: "Plan a passage", manualChecks: [step("s1", "Open Settings › Stations", "14 stations are listed")], checkVerdicts: {} });
  for (const id of [CURVE, SHELL, CACHE, SEARCH, IMPORT]) set(id, { assignee: MAYA });
}

const state = (c: Json) => {
  const checks = c.manualChecks as { id: string }[];
  const v = c.checkVerdicts as Record<string, { status: string }>;
  if (checks.some((s) => v[s.id]?.status === "ko")) return "ko";
  return checks.every((s) => v[s.id]) ? "ok" : "todo";
};

export function recetteOf(cards: Json[], now: number): Json {
  const by = new Map<string, Json[]>();
  for (const c of cards.filter((c) => c.status === "done" && (c.manualChecks as unknown[]).length > 0)) {
    const usage = String(c.usageGroup ?? "");
    by.set(usage, [...(by.get(usage) ?? []), {
      cardId: c.id, capability: c.capability, title: c.title, usage, repoPath: REPO, assignee: c.assignee, category: null,
      state: state(c), aside: false, asideBy: null, followUpDone: false, fixCardId: null,
      shots: c.id === CURVE ? [TIDE_NAME] : [], deliveredAt: Number(c.updatedAt) || now, project: null, phaseId: c.phaseId, phase: "Offline first",
      runId: c.runId, lot: "Storage", prUrl: null,
      steps: (c.manualChecks as { id: string }[]).map((s) => ({ ...s, cardId: c.id, verdict: (c.checkVerdicts as Json)[s.id] ?? null })),
    }]);
  }
  return { groups: [...by].map(([usage, entries]) => ({ usage: usage || null, entries })) };
}

// ---- the bell ------------------------------------------------------------------------------------
let n = 0;
const entry = (o: Json, ago: number, now: number) => ({ id: ++n, ts: now - ago * MIN, cwd: REPO, pushed: true, read: false, ...o });
export function notifyLog(now: number): Json[] {
  n = 0;
  return [
    entry({ status: "blocked", agent: "claude", workspaceLabel: "tidewatch", paneId: "w1:p4", cardId: SURGE, cardTitle: "Storm surge data source", cardStatus: "blocked", category: "todo", fact: { kind: "question" }, subtitle: "Which surge feed do we trust: national or harbour?" }, 2, now),
    entry({ status: "note", agent: "claude", workspaceLabel: "tidewatch", paneId: "w1:p1", cardTitle: "Offline first", category: "todo", fact: { kind: "question" }, subtitle: "The orchestrator asks for a decision: national or harbour feed for storm surge" }, 6, now),
    entry({ status: "done", agent: "claude", workspaceLabel: "tidewatch", paneId: "w1:p5", cardId: CURVE, cardTitle: "Tide curve for one day", cardStatus: "done", category: "shipped", subtitle: "The curve reads on a phone; its recette is waiting for you" }, 42, now),
    entry({ status: "done", cardTitle: "Storage", category: "shipped", fact: { kind: "lotDone", cards: 4, merged: 4 } }, 55, now),
    entry({ status: "note", cardTitle: "Offline banner with retry", cardId: BANNER, category: "info", fact: { kind: "mention", who: "jonas" } }, 130, now),
    entry({ status: "done", agent: "claude", workspaceLabel: "tidewatch", paneId: "w1:p6", cardId: CACHE, cardTitle: "Cache seven days of tide tables", cardStatus: "done", category: "shipped", read: true }, 190, now),
    entry({ status: "blocked", agent: "claude", workspaceLabel: "tidewatch", paneId: "w1:p2", cardId: SYNC, cardTitle: "Sync queue for saved spots", cardStatus: "blocked", category: "todo", fact: { kind: "question" }, read: true, subtitle: "Which edit wins when two devices changed the same spot?" }, 250, now),
  ];
}

// ---- documents -----------------------------------------------------------------------------------
const DOCS: Record<string, { title: string; text: string }> = {
  "README.md": { title: "Tidewatch", text: "# Tidewatch\n\nTide tables and passage planning for small boats — works on a phone, works offline.\n\n## Run it\n\n```sh\nbun install\nbun run dev\n```\n\nSee the [guide](docs/guide.md) for the data sources and the [decisions](.adr/0001-cache-tides-in-indexeddb.md) behind the offline mode.\n" },
  "docs/guide.md": { title: "Guide: stations and data sources", text: "# Guide\n\n## Stations\n\n14 harbour stations ship with the app (Settings › Stations).\n\n## Where the tides come from\n\n- **Tide tables** — the national tide service, seven days cached per station\n- **Storm surge** — one feed, chosen in [ADR 0002](../.adr/0002-national-surge-feed.md)\n\n## Offline\n\nEdits made offline are queued and replayed in order when the network is back. Last write wins.\n" },
  "docs/plan/phase-1-offline-first.md": { title: "Phase 1 — Offline first", text: "# Phase 1 — Offline first\n\nGoal: the app is usable on a boat with no network.\n\n## Lots\n\n1. **Storage** — cache seven days of tide tables, offline app shell *(delivered)*\n2. **Sync** — sync queue, offline banner, storm surge source, day swipe *(in progress)*\n3. **Polish** — night palette, PDF export\n\n## Done when\n\n- every screen opens offline\n- an edit made offline survives a restart\n" },
  "docs/plan/phase-2-passage-planning.md": { title: "Phase 2 — Passage planning", text: "# Phase 2 — Passage planning\n\nPlan a passage from tides and surge: departure window, legs, a PDF to print.\n\nStarts when phase 1 is done.\n" },
  ".adr/0001-cache-tides-in-indexeddb.md": { title: "0001 — Cache tides in IndexedDB", text: "# 0001 — Cache tides in IndexedDB\n\nStatus: Accepted · 2026-11-18\n\n## Decision\n\nSeven days of tide tables per saved station live in IndexedDB.\n\n## Why not the service worker cache\n\nThe tables are queried by day and station; the cache API only matches whole URLs.\n" },
  ".adr/0002-national-surge-feed.md": { title: "0002 — National feed for storm surge", text: "# 0002 — National feed for storm surge\n\nStatus: Accepted · 2026-12-04\n\n## Decision\n\nThe national feed: 14 stations, one key, 15-minute refresh. The harbour feed may come later as an override.\n\n## Why not harbour first\n\nIt covers 6 of our 14 stations.\n" },
};
const file = (path: string) => ({ path, title: DOCS[path]!.title, size: DOCS[path]!.text.length });

export function docsIndex(): Json {
  return {
    ref: "main",
    rubrics: [
      { id: "readme", label: "Read me", docs: [file("README.md"), file("docs/guide.md")] },
      { id: "plan", label: "Plan", docs: [file("docs/plan/phase-1-offline-first.md"), file("docs/plan/phase-2-passage-planning.md")] },
      { id: "adr", label: "Decisions", docs: [file(".adr/0001-cache-tides-in-indexeddb.md"), file(".adr/0002-national-surge-feed.md")] },
    ],
    other: [],
    decisions: [
      { kind: "adr", path: ".adr/0002-national-surge-feed.md", title: "0002 — National feed for storm surge", status: "Accepted", date: "2026-12-04" },
      { kind: "adr", path: ".adr/0001-cache-tides-in-indexeddb.md", title: "0001 — Cache tides in IndexedDB", status: "Accepted", date: "2026-11-18" },
    ],
    bilan: [],
  };
}

export function docFile(path: string): Json | undefined {
  const d = DOCS[path];
  return d && { path, text: d.text, truncated: false };
}

export const searchDocs = (q: string): Json => ({
  paths: Object.entries(DOCS).filter(([, d]) => d.text.toLowerCase().includes(q.toLowerCase())).map(([p]) => p),
});

export const deliverablesOf = (cardId: string, now: number): Json[] =>
  cardId === CURVE ? [{ name: TIDE_NAME, size: Math.round(TIDE_PNG.length * 0.75), mime: "image/png", publishedAt: now - 45 * MIN, by: "agent" }] : [];
