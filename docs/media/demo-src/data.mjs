// The invented herd both capture.mjs (the film) and record.mjs (the playable demo) lay over the seeded bridge.
import { readFileSync } from "node:fs";

export const BASE = process.env.BASE ?? "http://127.0.0.1:8799";
const seeded = JSON.parse(readFileSync(new URL("./seeded.json", import.meta.url), "utf8"));
export const REPO = seeded.repo;
export const q = `?repo=${encodeURIComponent(REPO)}`;
export const ORCH = "w1:p1";
const now = Date.now();

const C = seeded.cards;
const ME = "maya@example.com", JONAS = "jonas@example.com", LIN = "lin@example.com";
const people = {
  me: ME,
  pair: "pair-studio",
  people: [ME, JONAS, LIN],
  names: {
    [ME]: { name: "Maya Okafor", initials: "MO", email: ME },
    [JONAS]: { name: "Jonas Weber", initials: "JW", email: JONAS },
    [LIN]: { name: "Lin Tran", initials: "LT", email: LIN },
  },
};
// What a launched lot looks like from the herd: one live agent per card in flight.
const live = {
  [C.sync]: { n: 2, status: "working", by: ME, said: "Replaying the queued edits against the API", ctxPct: 38, min: 7 },
  [C.banner]: { n: 3, status: "working", by: JONAS, said: "Wiring the retry button to the sync queue", ctxPct: 21, min: 4 },
  [C.surge]: { n: 4, status: "blocked", by: LIN, said: "Which surge feed do we trust: national or harbour?", ctxPct: 12, min: 2 },
};
const titles = {};
const agent = (n, extra) => ({
  paneId: `w1:p${n}`,
  workspaceId: "w1",
  workspaceLabel: "tidewatch",
  workspaceNumber: 1,
  tabId: `w1:t${n}`,
  agent: "claude",
  status: "working",
  cwd: "~/git/tidewatch",
  focused: false,
  model: "Sonnet 5.5",
  ...extra,
});
const herd = () =>
  Object.entries(live).map(([cardId, a]) =>
    agent(a.n, { status: a.status, cardId, cardTitle: titles[cardId], said: a.said, ctxPct: a.ctxPct, statusSince: now - a.min * 60_000 }),
  );
const dress = (r) => ({
  ...r,
  identities: { [REPO]: people },
  cards: r.cards.map((c) => {
    titles[c.id] = c.title;
    const a = live[c.id];
    const who = { createdBy: ME, assignee: a?.by ?? (c.id === C.swipe ? JONAS : c.id === C.night ? LIN : null) };
    if (!a) return { ...c, ...who };
    return { ...c, ...who, runtime: { paneId: `w1:p${a.n}`, agent: "claude", agentStatus: a.status, cwd: "~/git/tidewatch", workspaceId: "w1", workspaceLabel: "tidewatch" } };
  }),
});

const say = (role, text, i) => ({ uuid: `t${i}`, ts: new Date(new Date().setHours(14, 10 + i, 0)).toISOString(), role, parts: [{ kind: "text", text }] });
const talk = [
  say("user", "We ship offline mode this month. What's the plan?", 1),
  say(
    "assistant",
    "Here is how I'd cut it:\n\n- **Storage** — cache seven days of tide tables, offline app shell\n- **Sync** — sync queue, offline banner, storm surge source, day swipe\n- **Polish** — night palette, PDF export\n\nStorage and Sync don't wait on the design work, so they can start now. I filed the eight cards in the phase **Offline first** and updated the roadmap.",
    2,
  ),
  say("user", "Good. Launch Sync when Storage is merged.", 3),
  say("assistant", "Storage is merged — both PRs green. **Sync** is running: three agents, each in its own worktree. I'll call you if one gets stuck.", 4),
];

// Every scene sees a connected herd and never the name of the machine the capture runs on.
export const base = {
  "GET /api/snapshot": (s) => ({ ...s, bridge: "connected", agents: herd(), sessions: [{ name: "default", isPrimary: true, reachable: true, agents: 3, working: 2, blocked: 1 }] }),
  "GET /api/cards": dress,
  "GET /api/runs": (r) => ({ runs: r.runs.map((l) => (l.id === seeded.lots.sync ? { ...l, launchedAt: now - 9 * 60_000 } : l)) }),
  "GET /api/peers": { name: "studio", invitation: null, inbound: [], outbound: [], environments: [], error: null },
  "GET /api/herd": { peers: [], local: { name: "studio", engine: null } },
  "GET /api/orchestrator": { paneId: ORCH, running: true, working: false, ctxPct: 31, memoryUpdatedAt: now - 3_600_000, roadmapRevision: 1 },
  [`GET /api/pane/${ORCH}/history`]: { paneId: ORCH, available: true, entries: talk, hasMore: false, total: talk.length, fileTruncated: false, queued: [] },
  [`GET /api/pane/${ORCH}`]: { paneId: ORCH, text: "", truncated: false, revision: 1 },
  "GET /api/transcribe/openai": { keyConfigured: true },
  "POST /api/voice/session": { sdp: "demo", call: "demo" },
  "GET /api/voice/replies": { cursor: 0, replies: [] },
  "POST /api/voice/hangup": { ok: true },
};

const remote = (n, cardTitle, status, said, ctxPct, min) =>
  agent(n, { paneId: `p${n}`, workspaceLabel: "ferry-api", cwd: "~/git/ferry-api", status, cardTitle, said, ctxPct, statusSince: now - min * 60_000 });
export const machines = {
  "GET /api/peers": {
    name: "studio",
    invitation: null,
    inbound: [],
    outbound: [
      { name: "workshop", url: "https://workshop.example", pairedAt: "2026-11-02T10:00:00.000Z" },
      { name: "render-box", url: "https://render-box.example", pairedAt: "2026-11-20T10:00:00.000Z" },
    ],
    environments: [],
    error: null,
  },
  "GET /api/herd": {
    local: { name: "studio", engine: { engine: "hc", hc: { version: "0.1.20", generation: 3 } } },
    peers: [
      {
        peer: "workshop", state: "connected", error: null, pair: "pair-workshop", engine: { engine: "hc", hc: { version: "0.1.20", generation: 3 } },
        agents: [
          remote(7, "Timetable import from GTFS", "working", "Parsing the winter timetable", 44, 12),
          remote(9, "Booking API: seat holds", "blocked", "Hold seats for 10 or 15 minutes?", 17, 3),
        ],
      },
      {
        peer: "render-box", state: "connected", error: null, pair: "pair-render", engine: { engine: "hc", hc: { version: "0.1.20", generation: 3 } },
        agents: [remote(3, "Render the harbour map tiles", "working", "Zoom level 12 of 16", 26, 31)],
      },
    ],
  },
};

export const thread = {
  [`GET /api/project/comments`]: {
    comments: [
      { id: 1, ts: now - 42 * 60_000, by: JONAS, as: "person", text: "@maya the offline banner is up for review — can you try it on the boat tablet?", mentions: ["maya"] },
      { id: 2, ts: now - 30 * 60_000, by: null, as: "orchestrator", text: "Sync is 0 of 4 merged: two cards in flight, one waiting on the surge feed question.", mentions: [] },
      { id: 3, ts: now - 21 * 60_000, by: LIN, as: "person", text: "National feed for the surge data, it covers every station we list.", mentions: [] },
      { id: 4, ts: now - 12 * 60_000, by: ME, as: "person", text: "Agreed. @jonas testing the banner tonight, I'll leave notes on the card.", mentions: ["jonas"] },
      {
        id: 5, ts: now - 5 * 60_000, by: null, as: "agent", text: "Offline banner checked on three screen sizes. Two small fixes, details attached.", mentions: [],
        attachment: {
          title: "Offline banner: test notes",
          text: "## What was tried\n\n- Phone, tablet and desk widths\n- Flight mode during a sync\n\n## Fixed\n\n- The retry button was hidden behind the tab bar\n- The stale date read in UTC\n\n## Left\n\nThe surge data question, still waiting for an answer.",
        },
      },
    ],
    sync: { syncedAt: now - 40_000, retrying: false, pending: [] },
  },
};
