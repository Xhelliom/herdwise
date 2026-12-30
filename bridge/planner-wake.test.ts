// A lot prepared by another repo's orchestrator wakes it when its own repo has none.
import { describe, expect, it } from "bun:test";

import { handleBoardRoute } from "./board-routes.ts";
import { BoardDb } from "./db.ts";
import { HaltedWaker, REMIND_MS } from "./halted-wake.ts";
import { orchestratorLabel } from "./orchestrator.ts";
import { OrchestratorNudger } from "./orchestrator-nudge.ts";
import type { EngineSnapshot } from "./state-engine.ts";

const flush = () => new Promise((r) => setTimeout(r, 0));
const orch = (paneId: string, cwd: string) => ({ paneId, workspaceLabel: orchestratorLabel(cwd), cwd, status: "idle" });
const snap = (...agents: object[]) => ({ bridge: "connected", shellPanes: [], agents }) as unknown as EngineSnapshot;
const A = orch("a1", "/g/a");
const B = orch("b1", "/g/b");

async function call(db: BoardDb, live: EngineSnapshot, method: string, path: string, body?: unknown, pane?: string) {
  const ctx = {
    db,
    herdr: {},
    engine: { current: () => live },
    cfg: {},
    audit: { record: () => {} },
    session: "default",
    guard: () => null,
    device: null,
    json: (data: unknown, status = 200) => new Response(JSON.stringify(data), { status }),
    text: (text: string, status: number) => new Response(text, { status }),
  } as never;
  const headers: Record<string, string> = pane ? { "x-herdwise-pane": pane } : {};
  const res = await handleBoardRoute(path.split("?")[0]!, new Request(`http://x${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), ctx);
  return { status: res!.status, text: await res!.text() };
}

/** A lot of /g/b, created through the route by `pane` (null: the operator). */
async function world(pane: string | null = "a1", live = snap(A), share = false) {
  const db = new BoardDb(":memory:");
  if (share) db.setRepoShare("/g/b", "origin");
  const card = db.createCard({ title: "Ma carte", repoPath: "/g/b", status: "ready" });
  const made = await call(db, live, "POST", "/api/runs", { cardIds: [card.id], foldInCap: 0, planned: true, name: "Sélecteur" }, pane ?? undefined);
  expect(made.status).toBe(201);
  const runId = JSON.parse(made.text).run.id as string;
  db.launchRun(runId);
  const sent: { to: string; text: string }[] = [];
  const herdr = {
    getAgent: async () => ({ interactive_ready: true, agent_status: "idle" }),
    promptAgent: async (o: { target: string; text: string }) => void sent.push({ to: o.target, text: o.text }),
    sendPaneKeys: async () => {},
  } as never;
  const nudger = new OrchestratorNudger(db, herdr, undefined, async () => null);
  const clock = { t: Date.now() };
  const waker = new HaltedWaker(db, herdr, () => clock.t, async (_h, to, text) => !!sent.push({ to, text }));
  return { db, card, runId, sent, nudger, waker, clock, made };
}
type World = Awaited<ReturnType<typeof world>>;

const finish = async (w: World, live: EngineSnapshot) => {
  w.db.recordRunEvent(null, "run.finished", { runId: w.runId });
  w.nudger.update(live);
  await flush();
};
const noRights = (text: string) => {
  expect(text).not.toContain("/launch");
  expect(text).not.toContain("/resume");
};

describe("a lot prepared by another repo's orchestrator", () => {
  it("wakes it once at the end of the lot, naming the lot, the project and its cards, with no right granted", async () => {
    const w = await world();
    w.db.armAutonomy("/g/b", true);
    w.db.patchCard(w.card.id, { status: "done" });
    await finish(w, snap(A));
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]!.to).toBe("a1");
    for (const part of ["Sélecteur", "« b »", "Ma carte", "Mergées :", "Tu l'avais préparé, reprends ton travail qui en dépendait"]) expect(w.sent[0]!.text).toContain(part);
    noRights(w.sent[0]!.text);
    expect(w.db.autonomyOf("/g/b").armed).toBe(false);
  });

  it("says which card was not merged and why, during the lot and at its end", async () => {
    const w = await world();
    w.db.recordRunEvent(w.card.id, "run.merge", { runId: w.runId, merged: false, reason: "le check ci a échoué" });
    w.nudger.update(snap(A));
    await flush();
    await finish(w, snap(A));
    expect(w.sent.map((s) => s.to)).toEqual(["a1", "a1"]);
    for (const { text } of w.sent) {
      for (const part of ["Sélecteur", "« b »", "Ma carte", "le check ci a échoué"]) expect(text).toContain(part);
      noRights(text);
    }
    expect(w.sent[1]!.text).toContain("Non mergées :");
  });

  it("tells a halted lot with the usual reminder, to be taken to the operator", async () => {
    const w = await world();
    w.db.recordRunEvent(w.card.id, "run.halted", { runId: w.runId, reason: "lead muet" });
    const tick = async (ms: number) => {
      w.clock.t += ms;
      w.waker.update(snap(A));
      await flush();
    };
    await tick(0);
    await tick(60_000);
    expect(w.sent).toHaveLength(1);
    await tick(REMIND_MS);
    expect(w.sent).toHaveLength(2);
    expect(w.sent[0]!.to).toBe("a1");
    for (const part of ["Sélecteur", "« b »", "Ma carte", "lead muet", "l'opérateur"]) expect(w.sent[0]!.text).toContain(part);
    noRights(w.sent[0]!.text);
  });

  it("wakes only the lot's own orchestrator when it lives, with the usual message", async () => {
    const w = await world();
    const own = await world(null);
    w.db.recordRunEvent(w.card.id, "run.halted", { runId: w.runId, reason: "lead muet" });
    w.waker.update(snap(A, B));
    await finish(w, snap(A, B));
    expect(w.sent.map((s) => s.to)).toEqual(["b1", "b1"]);
    expect(w.sent[1]!.text).toContain("Fais à l'opérateur un bilan COURT");
    // Same bytes as a lot nobody else prepared.
    await finish(own, snap(B));
    expect(w.sent[1]!.text.replaceAll(w.card.id, "#")).toBe(own.sent[0]!.text.replaceAll(own.card.id, "#"));
  });

  it("follows the preparer to its renewed pane", async () => {
    const w = await world();
    await finish(w, snap(orch("a2", "/g/a")));
    expect(w.sent.map((s) => s.to)).toEqual(["a2"]);
  });

  it("keeps nothing for the operator, a plain agent or the repo's own orchestrator", async () => {
    for (const [pane, live] of [[null, snap(A)], ["w1", snap({ paneId: "w1", workspaceLabel: "card", cwd: "/g/a", status: "idle" })], ["b1", snap(B)]] as const) {
      const w = await world(pane, live);
      expect(w.db.plannerRepo(w.runId)).toBeNull();
      await finish(w, snap(A));
      expect(w.sent).toHaveLength(0);
    }
  });

  it("never lets the preparer's path into the API or the shared journal", async () => {
    const w = await world("a1", snap(A), true);
    expect(w.db.plannerRepo(w.runId)).toBe("/g/a");
    expect(w.made.text).not.toContain("/g/a");
    expect((await call(w.db, snap(A), "GET", "/api/runs")).text).not.toContain("/g/a");
    const outbox = JSON.stringify(w.db.dump().journal_outbox);
    expect(outbox).toContain("run.set");
    expect(outbox).not.toContain("/g/a");
  });
});
