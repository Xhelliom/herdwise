import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { handleBoardRoute } from "./board-routes.ts";
import { CALM_SETTINGS } from "./cards.ts";
import { BoardDb, MEMORY_MAX_CHARS, projectThreadKey } from "./db.ts";
import { authorLabel } from "./mention-wake.ts";
import { findOrchestrator, isOrchestratorAgent, orchestratorLabel, orchestratorMarker, ORCH_MODEL_KEY } from "./orchestrator.ts";
import { CHIEF_NAMES, chiefLabel, chiefMarker, chiefOfPane, findChief, MAX_CHIEFS, withChiefs } from "./phase-chief.ts";
import { LostAgentResumer } from "./resume-lost.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import { ClaudeTranscriptSource, mangleProjectDir } from "./transcript.ts";
import type { AgentView } from "./types.ts";

const ORCH = { "x-herdwise-pane": "orch" };
const pane = (paneId: string, workspaceLabel: string, cwd: string, o: Partial<AgentView> = {}) =>
  ({ paneId, workspaceId: "w", workspaceLabel, cwd, agent: "claude", status: "idle", ...o }) as AgentView;

/** A board over a fake herd whose started agents show up in the snapshot, as herdr's would. */
function world(file = ":memory:") {
  const repo = mkdtempSync(join(tmpdir(), "herdwise-chief-"));
  mkdirSync(join(repo, ".git"));
  const root = mkdtempSync(join(tmpdir(), "herdwise-chief-tr-"));
  const w = {
    repo,
    root,
    db: new BoardDb(file),
    agents: [pane("orch", orchestratorLabel(repo), repo)],
    shells: [] as AgentView[],
    bridge: "connected",
    starts: [] as string[][],
    prompts: [] as string[],
    snap: () => ({ agents: w.agents, shellPanes: w.shells, workspaces: [], tabs: [], bridge: w.bridge }) as unknown as EngineSnapshot,
    call: async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const res = await handleBoardRoute(path.split("?")[0]!, new Request(`http://x${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), ctx);
      const text = await res!.text();
      return { status: res!.status, text, body: (text.startsWith("{") ? JSON.parse(text) : null) as any };
    },
    start: (id: string, headers: Record<string, string> = {}) => w.call("POST", `/api/phases/${id}/chief`, {}, headers),
    chief: async (id: string) => (await w.call("GET", `/api/phases?repo=${encodeURIComponent(repo)}`)).body.phases.find((p: { id: string }) => p.id === id).chief,
    phase: (name: string, goal = "") => w.db.createPhase({ repoPath: repo, name, goal }),
    autonomy: (enabled: boolean) => w.db.setAutonomy(repo, { enabled, maxChain: 1, stopOnRed: true, startWhenIdle: false, maxRounds: 5 }),
    /** The start prompt, logged as Claude would. */
    log: (id: string, prompt: string, at = Date.now()) => {
      const dir = join(root, mangleProjectDir(repo));
      mkdirSync(dir, { recursive: true });
      const line = (type: string, content: string, extra = {}) => JSON.stringify({ type, timestamp: new Date(at).toISOString(), message: { content, ...extra } });
      writeFileSync(join(dir, `${id}.jsonl`), [line("user", prompt), line("assistant", "ok", { stop_reason: "end_turn" })].join("\n"));
    },
  };
  let n = 0;
  const opened = new Map<string, { label: string; cwd: string }>();
  const herdr = {
    createWorkspace: async (o: { cwd: string; label: string }) => {
      const paneId = `t${++n}`;
      opened.set(paneId, o);
      return { paneId };
    },
    startAgent: async (o: { paneId: string; args?: string[] }) => {
      w.starts.push(o.args ?? []);
      const at = opened.get(o.paneId) ?? { label: w.shells.find((s) => s.paneId === o.paneId)!.workspaceLabel, cwd: repo };
      w.shells = w.shells.filter((s) => s.paneId !== o.paneId);
      w.agents = [...w.agents, pane(o.paneId, at.label, at.cwd)];
    },
    getAgent: async () => ({ interactive_ready: true, agent_status: "working" }),
    promptAgent: async (o: { text: string }) => void w.prompts.push(o.text),
    sendPaneKeys: async () => {},
  };
  const ctx = {
    get db() {
      return w.db;
    },
    herdr,
    engine: { current: w.snap },
    copilot: {},
    cfg: { boardAgentKind: "claude", boardCopilotKind: "", transcriptRoot: root },
    audit: { record: () => {} },
    session: "default",
    guard: () => null,
    device: null,
    json: (data: unknown, status = 200) => new Response(JSON.stringify(data), { status }),
    text: (body: string, status: number) => new Response(body, { status }),
  } as never;
  return w;
}

const CHIEF_LOG = "11111111-0000-4000-8000-000000000001";
const ORCH_LOG = "22222222-0000-4000-8000-000000000002";

describe("starting a phase's chief", () => {
  it.concurrent("opens ONE agent that knows its phase, its goal and its note, on the orchestrator's model", async () => {
    const w = world();
    const p = w.phase("Socle", "poser la base");
    w.db.setRepoModel(w.repo, ORCH_MODEL_KEY, { provider: null, model: "opus", effort: "high" });
    w.db.setPhaseChiefName(p.id, "Margot");
    w.db.putPhaseChiefNote(p.id, "le lot 1 attend sa relecture");
    const [a, b] = await Promise.all([w.start(p.id), w.start(p.id)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.paneId).toBe(b.body.paneId);
    expect((await w.start(p.id)).body).toMatchObject({ started: false, paneId: a.body.paneId, name: "Margot" });
    expect(w.starts).toEqual([["--model", "opus", "--effort", "high", "--settings", CALM_SETTINGS]]);
    expect(w.prompts).toHaveLength(1);
    for (const s of [chiefMarker(p.id), "Margot", "Socle", "poser la base", "le lot 1 attend sa relecture", "Fait :", "Bloqué :", "À décider :", "/api/project/comments"]) expect(w.prompts[0]).toContain(s);
    expect(await w.chief(p.id)).toEqual({ name: "Margot", paneId: a.body.paneId, alive: true });
  });

  it.concurrent("refuses an unknown phase, a validated one, and a herd it cannot read", async () => {
    const w = world();
    const p = w.phase("Socle");
    expect((await w.start("nope")).status).toBe(404);
    w.bridge = "disconnected";
    expect((await w.start(p.id)).status).toBe(503);
    w.bridge = "connected";
    w.db.closePhase(p.id, { moveOpenTo: null });
    expect((await w.start(p.id)).status).toBe(409);
    expect(w.starts).toEqual([]);
  });

  it.concurrent("is the operator's, or the repo's orchestrator's under autonomy; any other pane gets a 403", async () => {
    const w = world();
    const p = w.phase("Socle");
    const q = w.phase("Suite");
    expect((await w.start(p.id, ORCH)).status).toBe(403); // autonomy off
    w.autonomy(true);
    w.agents.push(pane("worker", "card-x", w.repo), pane("other", orchestratorLabel("/g/other"), "/g/other"));
    for (const id of ["worker", "other", "gone"]) expect((await w.start(p.id, { "x-herdwise-pane": id })).status).toBe(403);
    expect(w.starts).toEqual([]);
    const ok = await w.start(p.id, ORCH);
    expect(ok.status).toBe(200);
    expect((await w.start(q.id, { "x-herdwise-pane": ok.body.paneId })).status).toBe(403); // a chief starts no chief
  });

  it.concurrent(`keeps at most ${MAX_CHIEFS} alive per repo, even asked all at once`, async () => {
    const w = world();
    const ids = Array.from({ length: MAX_CHIEFS + 1 }, (_, i) => w.phase(`P${i}`).id);
    const got = await Promise.all(ids.map((id) => w.start(id)));
    expect(got.map((r) => r.status)).toEqual([200, 200, 200, 409]);
    expect((await w.start(ids[3]!)).status).toBe(409);
    expect((await w.start(ids[0]!)).body.started).toBe(false); // one already there is not a fourth
    w.agents = w.agents.filter((a) => a.paneId !== got[0]!.body.paneId);
    expect((await w.start(ids[3]!)).status).toBe(200);
  });
});

describe("its first name", () => {
  it.concurrent("is drawn from the list, distinct from every open phase's, past the list's end too", async () => {
    const w = world();
    const [last, ...held] = CHIEF_NAMES;
    for (const n of held) w.db.setPhaseChiefName(w.phase(n).id, n); // open phases whose chief sleeps
    expect((await w.start(w.phase("A").id)).body.name).toBe(last);
    const extra = (await w.start(w.phase("B").id)).body.name;
    expect(CHIEF_NAMES.map((n) => `${n} 2`)).toContain(extra);
  });

  it.concurrent("and its note survive a relaunch and a bridge restart", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "herdwise-chief-db-")), "board.db");
    const w = world(file);
    const p = w.phase("Socle");
    const first = (await w.start(p.id)).body;
    expect((await w.call("PUT", `/api/phases/${p.id}/chief/memory`, { note: "reprendre au lot 2" }, { "x-herdwise-pane": first.paneId })).status).toBe(200);
    w.agents = w.agents.filter((a) => a.paneId !== first.paneId);
    expect(await w.chief(p.id)).toEqual({ name: first.name, paneId: null, alive: false });
    w.db.close();
    w.db = new BoardDb(file);
    expect((await w.call("GET", `/api/phases/${p.id}/chief/memory`)).body.memory).toMatchObject({ name: first.name, note: "reprendre au lot 2" });
    const again = (await w.start(p.id)).body;
    expect(again).toMatchObject({ name: first.name, started: true });
    expect(w.prompts.at(-1)).toContain("reprendre au lot 2");
  });
});

describe("its note", () => {
  it.concurrent("is written by the chief or the operator, bounded like the orchestrator's", async () => {
    const w = world();
    const p = w.phase("Socle");
    const url = `/api/phases/${p.id}/chief/memory`;
    expect((await w.call("GET", url)).body).toEqual({ memory: null });
    expect((await w.call("PUT", url, { note: "x" })).status).toBe(409); // no chief yet
    const { paneId } = (await w.start(p.id)).body;
    expect((await w.call("PUT", url, { note: "x" }, ORCH)).status).toBe(403);
    expect((await w.call("PUT", url, { note: "x".repeat(MEMORY_MAX_CHARS + 1) }, { "x-herdwise-pane": paneId })).status).toBe(400);
    expect((await w.call("PUT", url, { note: "x".repeat(MEMORY_MAX_CHARS) }, { "x-herdwise-pane": paneId })).status).toBe(200);
    expect((await w.call("PUT", url, { note: "op" })).status).toBe(200);
  });
});

describe("a chief is never the orchestrator, nor the reverse", () => {
  it.concurrent("in the herd", async () => {
    const w = world();
    const p = w.phase("Socle");
    const { paneId, name } = (await w.start(p.id)).body;
    const chief = w.agents.find((a) => a.paneId === paneId)!;
    expect(isOrchestratorAgent(chief)).toBe(false);
    expect(chiefOfPane(w.db, chief)).toMatchObject({ name, phase: { id: p.id } });
    expect(chiefOfPane(w.db, w.agents[0]!)).toBeNull();
    // What the app reads off the snapshot: the chief's pane says who it is, the others are untouched.
    const [orch, seen] = withChiefs([w.agents[0]!, chief], w.db);
    expect(orch).toBe(w.agents[0]!);
    expect(seen).toMatchObject({ paneId: chief.paneId, chief: { name, phase: p.name } });
    expect(findOrchestrator(w.snap(), w.repo)).toBe("orch");
    w.agents = [chief];
    expect(findOrchestrator(w.snap(), w.repo)).toBeNull();
    w.agents = [pane("orch", orchestratorLabel(w.repo), w.repo)];
    expect(findChief(w.snap(), w.db, p)).toBeNull();
  });

  it.concurrent("by its conversation: each start resumes its own, in the same folder", async () => {
    const w = world();
    const p = w.phase("Socle");
    const q = w.phase("Suite");
    const first = (await w.start(p.id)).body;
    w.log(CHIEF_LOG, w.prompts[0]!);
    w.log(ORCH_LOG, `${orchestratorMarker(w.repo)} dans Herdwise.`, Date.now() + 1000);
    w.agents = [];
    expect((await w.start(p.id)).body).toMatchObject({ started: true, name: first.name });
    expect(w.starts.at(-1)).toContain(CHIEF_LOG);
    expect(w.prompts).toHaveLength(1); // the conversation already holds it
    await w.start(q.id); // another phase's chief starts afresh
    expect(w.starts.at(-1)).not.toContain("--resume");
    expect((await w.call("POST", "/api/orchestrator", { repoPath: w.repo })).status).toBe(200);
    expect(w.starts.at(-1)).toContain(ORCH_LOG);
  });

  it.concurrent("after a reboot: the lost terminal gets its own conversation back, a validated phase's does not", async () => {
    const w = world();
    const p = w.phase("Socle");
    w.db.setPhaseChiefName(p.id, "Margot");
    w.log(CHIEF_LOG, `${chiefMarker(p.id)} …`);
    w.log(ORCH_LOG, `${orchestratorMarker(w.repo)} dans Herdwise.`);
    const shell = pane("t9", "hc", w.repo, { workspaceId: "hc", paneLabel: chiefLabel("Margot", p.id), kind: "shell" });
    const starts: string[] = [];
    const herdr = { startAgent: async (o: { args: string[] }) => void starts.push(...o.args), getAgent: async () => ({ interactive_ready: true }) } as never;
    const scan = () => new LostAgentResumer(w.db, herdr, new ClaudeTranscriptSource(w.root), "claude", Date.now, async () => {}).scan({ ...w.snap(), agents: [], shellPanes: [shell] });
    expect((await scan()).resume).toHaveLength(1);
    expect(starts).toContain(CHIEF_LOG);
    w.db.closePhase(p.id, { moveOpenTo: null });
    expect((await scan()).resume).toEqual([]);
  });
});

it.concurrent("tidying never proposes an open phase's chief, and proposes it once the phase is validated", async () => {
  const w = world();
  const p = w.phase("Socle");
  const { paneId } = (await w.start(p.id)).body;
  const proposed = async () => (await w.call("GET", "/api/tidy")).body.candidates.map((c: { paneId: string }) => c.paneId);
  w.agents = w.agents.map((a) => (a.paneId === paneId ? { ...a, status: "done", statusSince: 1 } : a));
  expect(await proposed()).toEqual([]);
  expect((await w.call("POST", `/api/phases/${p.id}/close`, {})).status).toBe(200);
  expect(w.agents.some((a) => a.paneId === paneId)).toBe(true); // not closed by force
  w.agents = w.agents.map((a) => (a.paneId === paneId ? { ...a, status: "idle", statusSince: Date.now() } : a));
  expect(await proposed()).toEqual([paneId]);
});

it.concurrent("its messages in the project's thread carry its name and its phase", async () => {
  const w = world();
  const p = w.phase("Socle");
  w.db.setPeerIdentity(w.repo, "me@corp.io");
  const { paneId, name } = (await w.start(p.id)).body;
  const url = `/api/project/comments?repo=${encodeURIComponent(w.repo)}`;
  await w.call("POST", url, { text: "Fait : lot 1 planifié", chiefName: "forged" }, { "x-herdwise-pane": paneId });
  await w.call("POST", url, { text: "ok" }, ORCH);
  const got = (await w.call("GET", url)).body.comments;
  expect(got[0]).toMatchObject({ as: "agent", chiefName: name, chiefPhase: "Socle" });
  expect(got[1].as).toBe("orchestrator");
  expect(got[1].chiefName).toBeUndefined();
  expect(authorLabel(got[0])).toBe(`${name}, chef de la phase « Socle »`);
  expect(w.db.listEventsOf(projectThreadKey(w.repo), ["project.comment"])).toHaveLength(2);
});
