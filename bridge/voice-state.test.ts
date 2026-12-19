import { beforeEach, describe, expect, it } from "bun:test";
import { BoardDb } from "./db.ts";
import { orchestratorLabel } from "./orchestrator.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import { VoiceCalls, type Sock } from "./voice-calls.ts";
import { voiceContext, MAX_CHARS } from "./voice-context.ts";
import { liveSessionBody } from "./voice-live.ts";
import { boardState, feedVoiceState, MAX_STATE, STATE_EVERY_MS } from "./voice-state.ts";

const repo = "/g/app";
const agent = (paneId: string, status: string, more: object = {}) => ({ paneId, status, cwd: "/wt/x", agent: "claude", ...more });
const snapOf = (agents: object[] = [], bridge = "connected") => ({ bridge, agents, shellPanes: [], workspaces: [], tabs: [] }) as unknown as EngineSnapshot;

let db: BoardDb;
let now: number;
const card = (title: string, more: object = {}) => db.createCard({ title, repoPath: repo, ...more });
const lot = (name: string, ids: string[]) => {
  const run = db.createRun({ repoPath: repo, cardIds: ids, foldInCap: 0, name });
  db.launchRun(run.id);
  return run;
};
beforeEach(() => {
  now = Date.now();
  db = new BoardDb(":memory:", () => now);
});

describe("l'état du board, pour l'oreille", () => {
  it("dit les lots, les agents, les blocages et pourquoi, les livraisons et ce qui attend l'opérateur", () => {
    const [a, b, c, d, e] = ["Écran d'accueil", "Corriger `bridge/x.ts` du login", "Export", "Vieille carte", "À relire"].map((t) => card(t));
    const run = lot("Vitrine", [a!.id, b!.id, c!.id]);
    db.setStatus(a!.id, "done", "manual");
    db.setStatus(b!.id, "working", "t");
    db.openSession({ cardId: b!.id, paneId: "p1", agentKind: "claude" });
    db.setStatus(c!.id, "review", "t");
    db.recordRunEvent(c!.id, "run.halted", { runId: run.id, reason: "PR not merged: could not read /g/app/x.ts" });
    db.setStatus(d!.id, "orphaned", "t");
    db.setStatus(e!.id, "review", "t");
    const said = boardState(db, snapOf([agent("p1", "working")]), { repo }, "fr");
    expect(said).toContain("« Vitrine » : 1 carte finie sur 3, arrêté");
    expect(said).toContain("Au travail : 1 agent, sur « Corriger du login »");
    expect(said).toContain("« Export » (PR non mergée)");
    expect(said).toContain("« Vieille carte » (son agent n'est plus là)");
    expect(said).toContain("Dernières livraisons, la plus récente d'abord : « Écran d'accueil »");
    expect(said).toMatch(/à relire : « À relire »/);
    expect(said).not.toContain(run.id);
    expect(said).not.toContain("/g/");
    expect(said).not.toContain(".ts");
    expect(boardState(db, snapOf([agent("p1", "working")]), { repo }, "en")).toContain("At work: 1 agent, on “Corriger du login”");
  });

  it("compte un agent hors carte du dépôt, jamais l'orchestrateur ni un autre projet", () => {
    const orch = agent("p-o", "working", { cwd: repo, workspaceLabel: orchestratorLabel(repo) });
    expect(boardState(db, snapOf([orch, agent("p-z", "working", { cwd: "/g/other" })]), { repo }, "fr")).toContain("Aucun agent au travail");
    expect(boardState(db, snapOf([orch, agent("p-f", "working", { cwd: repo })]), { repo }, "fr")).toContain("Au travail : 1 agent, hors carte");
    db.createCard({ title: "Ailleurs", repoPath: "/g/other" });
    expect(boardState(db, snapOf(), { repo }, "fr")).not.toContain("Ailleurs");
  });

  it("pour l'agent d'une carte : sa carte et son lot, pas tout le projet", () => {
    const [a, b, c] = ["Mienne", "Sœur", "Étrangère"].map((t) => card(t));
    lot("Voix", [a!.id, b!.id]);
    lot("Autre lot", [c!.id]);
    for (const x of [a, b, c]) db.setStatus(x!.id, "blocked", "t");
    const said = boardState(db, snapOf(), { repo, cardId: a!.id }, "fr");
    expect(said).toContain("Ta carte : « Mienne », bloquée");
    expect(said).toContain("« Voix » : 0 carte finie sur 2");
    expect(said).toContain("« Sœur »");
    expect(said).not.toContain("Étrangère");
    expect(said).not.toContain("Autre lot");
  });

  it("tient dans un seul envoi et dit combien il en tait", () => {
    for (let i = 0; i < 40; i++) db.setStatus(card(`Une carte au titre très long ${i} ${"mot ".repeat(40)}`).id, i % 2 ? "blocked" : "review", "t");
    const said = boardState(db, snapOf(), { repo }, "fr");
    expect(said.length).toBeLessThanOrEqual(MAX_STATE);
    expect(said).toMatch(/et \d+ autres/);
  });

  it("partage le budget d'ouverture avec l'historique", () => {
    const entries = Array.from({ length: 40 }, (_, i) => ({ uuid: String(i), ts: "", role: "user", parts: [{ kind: "text", text: "a".repeat(4000) }] })) as never;
    const size = (ms: { content: { text: string }[] }[]) => ms.reduce((n, m) => n + m.content[0]!.text.length, 0);
    expect(size(voiceContext(entries, 8000))).toBeLessThanOrEqual(MAX_CHARS - 8000);
    expect(voiceContext(Array.from({ length: 200 }, (_, i) => ({ uuid: String(i), ts: "", role: "user", parts: [{ kind: "text", text: "a" }] })) as never, 10)).toHaveLength(126);
  });
});

describe("consignes", () => {
  it("la voix ne répond seule que de ce qui est écrit dans l'état, et délègue tout le reste et toute action", () => {
    const fr = liveSessionBody(repo, "v=0", undefined, "marin", [], undefined, "fr", "État du board : rien.").session;
    expect(fr.input[0]).toMatchObject({ role: "developer", content: [{ text: "État du board : rien." }] });
    expect(fr.input).toHaveLength(2);
    expect(fr.instructions).toContain("UNIQUEMENT si sa réponse est écrite dans le dernier « État du board »");
    expect(fr.instructions).toContain("toute action, délègue");
    expect(fr.instructions).toContain("Ne devine pas, ne complète pas");
    const en = liveSessionBody(repo, "v=0", undefined, "marin", [], undefined, "en").session;
    expect(en.instructions).toContain("ONLY if its answer is written in the latest “Board state”");
    expect(en.instructions).toContain("any action, delegate");
    expect(en.input).toHaveLength(1);
  });
});

describe("l'état suit le board pendant l'appel", () => {
  let t = 0;
  async function rig() {
    const sent: { type: string; content?: string; delegation_id?: string | null }[] = [];
    const timers: { ms: number; off: boolean }[] = [];
    let sock!: Sock;
    const calls = new VoiceCalls({
      now: () => now,
      after: (ms) => {
        const timer = { ms, off: false };
        timers.push(timer);
        return () => void (timer.off = true);
      },
      connect: () => {
        sock = { send: (s: string) => void sent.push(JSON.parse(s)), close: () => {}, onopen: null, onmessage: null, onerror: null, onclose: null };
        queueMicrotask(() => sock.onopen?.());
        return sock;
      },
    });
    const state = (s: EngineSnapshot) => boardState(db, s, { repo }, "fr");
    await calls.open({ id: "l", repo, key: "k", db, capMin: 30, state, told: state(snapOf()) });
    const emit = (type: string, more: object = {}) => sock.onmessage?.({ data: JSON.stringify({ type, ...more }) });
    const tick = (s = snapOf()) => feedVoiceState(s, (t += STATE_EVERY_MS), calls);
    return { calls, sent, emit, tick, timers };
  }

  it("envoie un contexte silencieux au changement, rien sinon, et pas plus souvent que prévu", async () => {
    const r = await rig();
    r.emit("session.resumed");
    r.tick();
    expect(r.sent).toEqual([]);
    db.setStatus(card("Neuve").id, "blocked", "t");
    feedVoiceState(snapOf(), t + 1, r.calls);
    expect(r.sent).toEqual([]);
    r.tick();
    r.tick();
    expect(r.sent).toEqual([expect.objectContaining({ type: "session.thinking.append", delegation_id: null, content: expect.stringContaining("Neuve") })]);
  });

  it("ignore un snapshot disconnected, et un appel qui raccroche", async () => {
    const r = await rig();
    r.emit("session.resumed");
    db.setStatus(card("Neuve").id, "blocked", "t");
    r.tick(snapOf([], "disconnected"));
    expect(r.sent).toEqual([]);
    r.calls.hangUp("l");
    r.tick();
    expect(r.sent.map((s) => s.type)).toEqual(["session.close"]);
    r.emit("session.closed");
    r.tick();
    expect(r.sent).toHaveLength(1);
  });

  it("en veille : rien ne part et le raccrochage n'est pas repoussé ; le dernier état part au réveil", async () => {
    const r = await rig();
    r.emit("session.resumed");
    r.emit("session.paused");
    const armed = r.timers.filter((x) => !x.off).length;
    const c = card("Neuve");
    db.setStatus(c.id, "blocked", "t");
    r.tick();
    db.patchCard(c.id, { title: "Renommée" });
    r.tick();
    expect(r.sent).toEqual([]);
    expect(r.timers.filter((x) => !x.off)).toHaveLength(armed);
    r.emit("session.resumed");
    expect(r.sent.map((s) => s.content)).toEqual([expect.stringContaining("Renommée")]);
  });

  it("une panne de lecture ne remonte jamais au moteur", async () => {
    const r = await rig();
    db.close();
    expect(() => r.tick()).not.toThrow();
  });
});
