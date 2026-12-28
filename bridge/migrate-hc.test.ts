import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BUILTIN_ADAPTERS } from "./adapters.ts";
import { handleBoardRoute } from "./board-routes.ts";
import { CALM_SETTINGS, outOfSight, reconcile } from "./cards.ts";
import { BoardDb } from "./db.ts";
import { isHerdr09Pane, migrateBlock, migrateToHc, migrationIdentity } from "./migrate-hc.ts";
import { findOrchestrator, isOrchestratorAgent } from "./orchestrator.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import { ClaudeTranscriptSource } from "./transcript.ts";
import type { AgentStatus, AgentView } from "./types.ts";

const pane = (status: AgentStatus = "idle", extra: Partial<AgentView> = {}): AgentView => ({
  paneId: "w1:p1",
  workspaceId: "w1",
  workspaceLabel: "demo",
  workspaceNumber: 1,
  tabId: "w1:t1",
  agent: "claude",
  status,
  cwd: "/wt/carte",
  focused: false,
  kind: "agent",
  agentSessionId: "uuid-1",
  ...extra,
});

const ok = { pane: pane(), adapter: BUILTIN_ADAPTERS.claude, hcUp: true };

describe("migrateBlock — when « Migrer vers herdr-core » is offered", () => {
  it("reads the engine off the pane id, not cfg.mux — a bridge reading both engines has both kinds", () => {
    expect(isHerdr09Pane("w1:p1")).toBe(true);
    expect(isHerdr09Pane("wW8:p12")).toBe(true);
    expect(isHerdr09Pane("t17")).toBe(false);
    expect(isHerdr09Pane("t1b")).toBe(false); 
    expect(isHerdr09Pane("t1m")).toBe(false); // past hex: measured 2026-11-07
  });

  it("offers it for a Claude agent at rest under 0.9 with hc up", () => {
    expect(migrateBlock(ok)).toBeNull();
    expect(migrateBlock({ ...ok, pane: pane("done") })).toBeNull();
  });

  it("says why not, one case at a time", () => {
    expect(migrateBlock({ ...ok, pane: pane("idle", { paneId: "t3" }) })).toBe("not-herdr09");
    expect(migrateBlock({ ...ok, pane: undefined })).toBe("no-pane");
    expect(migrateBlock({ ...ok, adapter: BUILTIN_ADAPTERS.codex })).toBe("not-claude");
    expect(migrateBlock({ ...ok, adapter: undefined })).toBe("not-claude");
    expect(migrateBlock({ ...ok, pane: pane("idle", { agentSessionId: undefined }) })).toBe("no-session-id");
    expect(migrateBlock({ ...ok, pane: pane("working") })).toBe("busy");
    expect(migrateBlock({ ...ok, pane: pane("blocked") })).toBe("busy");
    expect(migrateBlock({ ...ok, hcUp: false })).toBe("hc-down");
  });
});

/** A Mux that records calls; `failStart` makes its agent launch throw. */
function fakeMux(tag: string, calls: string[], failStart = false) {
  let n = 0;
  return {
    async closePane(id: string) { calls.push(`${tag}.close ${id}`); },
    async createWorkspace(o: { cwd: string }) { calls.push(`${tag}.shell ${o.cwd}`); return { paneId: `${tag}-${++n}` }; },
    async createTab(ws: string, o: { cwd: string }) { calls.push(`${tag}.tab ${ws} ${o.cwd}`); return { paneId: `${tag}-${++n}` }; },
    async startAgent(o: { paneId: string; kind: string; args?: string[] }) {
      calls.push(`${tag}.start ${o.paneId} ${o.kind} ${(o.args ?? []).join(" ")}`);
      if (failStart) throw new Error("refusé");
    },
    async getAgent() { return { interactive_ready: true }; },
  } as never;
}

function setup() {
  const db = new BoardDb(":memory:");
  const card = db.createCard({ title: "carte", repoPath: "/repo", baseRef: "main", status: "ready" });
  const session = db.openSession({ cardId: card.id, paneId: "w1:p1", agentSessionId: "uuid-1", agentKind: "claude" });
  db.setStatus(card.id, "review", "test");
  return { db, card, session };
}

const snap = (agents: AgentView[]): EngineSnapshot => ({ agents, shellPanes: [], workspaces: [], tabs: [], bridge: "connected" });
const noSleep = async () => {};
/** herdr names these panes' conversation: nothing is read off the disk. */
const noLogs = new ClaudeTranscriptSource("/nonexistent/projects");

describe("migrateToHc", () => {
  it("closes the 0.9 pane first, resumes the same conversation under hc, reattaches the card's session", async () => {
    const { db, card, session } = setup();
    const calls: string[] = [];
    const res = await migrateToHc({ source: noLogs, db, herdr: fakeMux("h9", calls), hc: fakeMux("hc", calls), sessionId: session.id, pane: pane(), name: "carte", sleep: noSleep });

    expect(res).toEqual({ ok: true, paneId: "hc-1" });
    expect(calls).toEqual([
      "h9.tab w1 /wt/carte",
      "h9.close w1:p1",
      "hc.shell /wt/carte",
      `hc.start hc-1 claude --resume uuid-1 --settings ${CALM_SETTINGS}`,
      "h9.close h9-1",
    ]);
    const after = db.getSession(session.id)!;
    expect(after.paneId).toBe("hc-1");
    expect(after.endedAt).toBeNull();
    expect(after.agentSessionId).toBe("uuid-1");
    expect(db.listEvents(card.id).some((e) => e.type === "session.migrated")).toBe(true);

    // A herdr09 snapshot cannot show the hc terminal: the card is not orphaned for it.
    reconcile(db, snap([]), Date.now() + 3_600_000);
    expect(db.getCard(card.id)!.status).toBe("review");
    expect(db.openSessionFor(card.id)?.id).toBe(session.id);
    outOfSight.delete(session.id);
  });

  it("spares a migrated session while its hc pane is absent, then follows it once a snapshot shows it", async () => {
    const { db, card, session } = setup();
    const res = await migrateToHc({ source: noLogs, db, herdr: fakeMux("h9", []), hc: fakeMux("hc", []), sessionId: session.id, pane: pane(), name: "carte", sleep: noSleep });
    expect(res).toEqual({ ok: true, paneId: "hc-1" });
    const later = Date.now() + 3_600_000;

    // A bridge that does not read hc: pane absent → session intact, card not orphaned, still spared.
    reconcile(db, snap([]), later);
    expect(db.getSession(session.id)!.endedAt).toBeNull();
    expect(db.getCard(card.id)!.status).toBe("review");
    expect(outOfSight.has(session.id)).toBe(true);

    // A bridge that reads hc: pane present → followed like any other, and no longer spared.
    reconcile(db, snap([pane("working", { paneId: "hc-1" })]), later);
    expect(db.getCard(card.id)!.status).toBe("working");
    expect(outOfSight.has(session.id)).toBe(false);

    // …so its pane going away now orphans the card, as for any session.
    reconcile(db, snap([]), later);
    expect(db.getCard(card.id)!.status).toBe("orphaned");
  });

  it("brings the agent back under 0.9 on the same resume when hc refuses, and says so", async () => {
    const { db, card, session } = setup();
    const calls: string[] = [];
    const res = await migrateToHc({ source: noLogs, db, herdr: fakeMux("h9", calls), hc: fakeMux("hc", calls, true), sessionId: session.id, pane: pane(), name: "carte", sleep: noSleep });

    expect(res.ok).toBe(false);
    expect(res).toMatchObject({ kind: "fell-back", paneId: "h9-1" });
    expect(calls).toEqual([
      "h9.tab w1 /wt/carte",
      "h9.close w1:p1",
      "hc.shell /wt/carte",
      `hc.start hc-1 claude --resume uuid-1 --settings ${CALM_SETTINGS}`,
      "hc.close hc-1",
      `h9.start h9-1 claude --resume uuid-1 --settings ${CALM_SETTINGS}`,
    ]);
    expect(db.getSession(session.id)!.paneId).toBe("h9-1");
    // Back in reconcile's sight: the 0.9 pane drives the card again.
    expect(outOfSight.has(session.id)).toBe(false);
    reconcile(db, snap([pane("working", { paneId: "h9-1" })]));
    expect(db.getCard(card.id)!.status).toBe("working");
  });

  it("touches nothing when 0.9 cannot open the spare shell the fallback needs", async () => {
    const { db, card, session } = setup();
    const calls: string[] = [];
    const herdr = { ...(fakeMux("h9", calls) as object), async createTab() { throw new Error("workspace_not_found"); } } as never;
    const res = await migrateToHc({ source: noLogs, db, herdr, hc: fakeMux("hc", calls), sessionId: session.id, pane: pane(), name: "carte", sleep: noSleep });

    expect(res).toMatchObject({ ok: false, kind: "untouched" });
    expect(calls).toEqual([]);
    expect(db.getSession(session.id)!.paneId).toBe("w1:p1");
    expect(db.getCard(card.id)!.status).toBe("review");
  });

  it("when both engines refuse, gives the resume command and lets reconcile orphan the card", async () => {
    const { db, card, session } = setup();
    const calls: string[] = [];
    const res = await migrateToHc({ source: noLogs, db, herdr: fakeMux("h9", calls, true), hc: fakeMux("hc", calls, true), sessionId: session.id, pane: pane(), name: "carte", sleep: noSleep });

    expect(res).toMatchObject({ ok: false, kind: "lost" });
    expect((res as { message: string }).message).toContain("claude --resume uuid-1");
    reconcile(db, snap([]), Date.now() + 3_600_000);
    expect(db.getCard(card.id)!.status).toBe("orphaned");
  });
});

describe("migrating a pane no card owns", () => {
  /** The hc engine's side of the migration, as the snapshot shows it afterwards: one space `hc`, the label on the pane. */
  function hcSide() {
    const shells: Array<{ cwd: string; label?: string; show?: { tab: string; title: string } }> = [];
    const calls: string[] = [];
    const hc = { ...(fakeMux("hc", calls) as object), async createWorkspace(o: (typeof shells)[number]) { shells.push(o); return { paneId: "t9" }; } } as never;
    const after = (): AgentView => pane("idle", { paneId: "t9", workspaceId: "hc", workspaceLabel: "hc", cwd: shells[0]!.cwd, paneLabel: shells[0]!.label });
    return { hc, calls, shells, after };
  }

  it("an orchestrator stays its repo's orchestrator, on the same conversation, with a tab in herdr-app", async () => {
    const orch = pane("idle", { workspaceLabel: "orchestrator-app", cwd: "/g/app" });
    expect(findOrchestrator(snap([orch]), "/g/app")).toBe("w1:p1");
    const { hc, calls, shells, after } = hcSide();

    const res = await migrateToHc({ source: noLogs, db: new BoardDb(":memory:"), herdr: fakeMux("h9", calls), hc, pane: orch, ...migrationIdentity(orch, null), sleep: noSleep });

    expect(res).toEqual({ ok: true, paneId: "t9" });
    expect(calls).toContain(`hc.start t9 claude --resume uuid-1 --settings ${CALM_SETTINGS}`);
    expect(shells[0]!.show).toEqual({ tab: "orch-app", title: "app · orchestrateur" });
    expect(findOrchestrator(snap([after()]), "/g/app")).toBe("t9");
    expect(isOrchestratorAgent(after())).toBe(true);
    // The label alone is not enough under hc either: another repo's directory is not this one's orchestrator.
    expect(findOrchestrator(snap([after()]), "/g/other")).toBeNull();
  });

  it("a free agent keeps the name it shows in the herd, and gets its own tab", async () => {
    const free = pane("idle", { workspaceLabel: "demo", paneLabel: "recherche", cwd: "/g/app" });
    const { hc, calls, shells, after } = hcSide();
    await migrateToHc({ source: noLogs, db: new BoardDb(":memory:"), herdr: fakeMux("h9", calls), hc, pane: free, ...migrationIdentity(free, null), sleep: noSleep });

    expect(shells[0]).toMatchObject({ label: "recherche", show: { tab: "pane-w1-p1", title: "app · recherche" } });
    expect(isOrchestratorAgent(after())).toBe(false);
    expect(migrationIdentity(pane("idle", { workspaceLabel: "demo" }), null).label).toBe("demo");
  });

  it("a card's agent is filed under its card's tab", () => {
    const { db, card } = setup();
    expect(migrationIdentity(pane(), db.getCard(card.id)).show.tab).toBe(card.id);
  });
});

describe("herdr 0.9 names no conversation: the pane's Claude process does", () => {
  const A = "11111111-1111-4111-8111-111111111111";
  const B = "22222222-2222-4222-8222-222222222222";
  const homes: string[] = [];
  afterAll(() => homes.forEach((h) => rmSync(h, { recursive: true, force: true })));

  /** Two Claude agents at rest in one directory, w1:p1 (pid 101, a card's) and w1:p2 (pid 102, free). */
  function world() {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "migrate-hc-")));
    homes.push(home);
    const log = join(home, "projects", "-wt-carte");
    mkdirSync(log, { recursive: true });
    mkdirSync(join(home, "sessions"));
    for (const id of [A, B]) writeFileSync(join(log, `${id}.jsonl`), "{}\n");
    const says = (pid: number, sessionId: string) => writeFileSync(join(home, "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId }));
    says(101, A);
    says(102, B);

    const db = new BoardDb(":memory:");
    const card = db.createCard({ title: "carte", repoPath: "/repo", baseRef: "main", status: "ready" });
    const session = db.openSession({ cardId: card.id, paneId: "w1:p1", agentSessionId: null, agentKind: "claude" });
    const calls: string[] = [];
    const hooks = { onSpare: () => {} };
    const h9 = fakeMux("h9", calls) as { createTab(ws: string, o: { cwd: string }): Promise<unknown> };
    const herdr = {
      ...h9,
      async createTab(ws: string, o: { cwd: string }) { hooks.onSpare(); return h9.createTab(ws, o); },
      async paneProcess(id: string) { return { pid: id === "w1:p1" ? 101 : 102, cwd: "/wt/carte", name: "claude" }; },
    };
    const agents = [pane("idle", { agentSessionId: undefined }), pane("idle", { paneId: "w1:p2", agentSessionId: undefined })];
    const ctx = {
      db, herdr, agents,
      hc: { ...(fakeMux("hc", calls) as object), async ping() { return true; } },
      engine: { current: () => snap(agents) },
      copilot: { paneId: null },
      cfg: { transcriptRoot: join(home, "projects") },
      audit: { record: () => {} },
      session: "default",
      guard: () => null,
      device: null,
      json: (data: unknown, status = 200) => new Response(JSON.stringify(data), { status }),
      text: (body: string, status: number) => new Response(body, { status }),
    } as never;
    const call = async (method: string, path: string, headers: Record<string, string> = {}) => {
      const res = (await handleBoardRoute(path.split("?")[0]!, new Request(`http://x${path}`, { method, headers }), ctx))!;
      return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> };
    };
    const resumed = () => calls.filter((c) => c.startsWith("hc.start")).map((c) => c.split(" ")[4]);
    const closed = () => calls.filter((c) => c.startsWith("h9.close w1:"));
    return { home, log, says, db, card, session, calls, hooks, agents, call, resumed, closed, cardPath: `/api/cards/${card.id}/migrate-hc` };
  }
  const P1 = "/api/panes/migrate-hc?pane=w1:p1";
  const P2 = "/api/panes/migrate-hc?pane=w1:p2";

  it("offers the migration, and each of two agents in one directory resumes its own conversation", async () => {
    const w = world();
    expect((await w.call("GET", P1)).body).toEqual({ available: true });
    expect((await w.call("POST", P1)).status).toBe(200);
    expect((await w.call("POST", P2)).status).toBe(200);
    expect(w.resumed()).toEqual([A, B]);
    // The card keeps the conversation even where the bridge does not read hc.
    expect(w.db.getSession(w.session.id)!.agentSessionId).toBe(A);
    outOfSight.delete(w.session.id);
  });

  it("the card's own route follows the same rule", async () => {
    const w = world();
    expect((await w.call("GET", w.cardPath)).body).toMatchObject({ available: true });
    rmSync(join(w.home, "sessions", "101.json"));
    expect((await w.call("GET", w.cardPath)).body).toMatchObject({ available: false, reason: "no-session-id" });
    expect((await w.call("POST", w.cardPath)).status).toBe(409);
    expect(w.calls).toEqual([]);
  });

  it("no session file, or a conversation that is not on disk: refused, the agent left open", async () => {
    for (const spoil of [(w: ReturnType<typeof world>) => rmSync(join(w.home, "sessions", "101.json")), (w: ReturnType<typeof world>) => rmSync(join(w.log, `${A}.jsonl`))]) {
      const w = world();
      spoil(w);
      expect((await w.call("GET", P1)).body).toEqual({ available: false, reason: "no-session-id" });
      expect(await w.call("POST", P1)).toMatchObject({ status: 409, body: { kind: "no-session-id" } });
      expect(w.calls).toEqual([]);
    }
  });

  it("resumes the last conversation named, up to the moment the agent is closed", async () => {
    const w = world();
    const C = "33333333-3333-4333-8333-333333333333";
    writeFileSync(join(w.log, `${C}.jsonl`), "{}\n");
    expect((await w.call("GET", P1)).body).toEqual({ available: true });
    w.hooks.onSpare = () => w.says(101, C);
    expect((await w.call("POST", P1)).status).toBe(200);
    expect(w.resumed()).toEqual([C]);
    outOfSight.delete(w.session.id);
  });

  it("the conversation lost between the check and the close: only the spare shell is closed", async () => {
    const w = world();
    w.hooks.onSpare = () => rmSync(join(w.home, "sessions", "101.json"));
    expect(await w.call("POST", P1)).toMatchObject({ status: 502, body: { kind: "untouched" } });
    expect(w.closed()).toEqual([]);
    expect(w.calls).toEqual(["h9.tab w1 /wt/carte", "h9.close h9-1"]);
    expect(w.db.getSession(w.session.id)!.paneId).toBe("w1:p1");
  });

  it("a busy agent stays busy, and an agent's pane is refused on both routes", async () => {
    const w = world();
    for (const path of [P1, w.cardPath]) expect((await w.call("POST", path, { "x-herdwise-pane": "w1:p2" })).status).toBe(403);
    w.agents[0]!.status = "working";
    expect((await w.call("GET", P1)).body).toEqual({ available: false, reason: "busy" });
    expect((await w.call("POST", P1)).status).toBe(409);
    expect(w.calls).toEqual([]);
  });
});
