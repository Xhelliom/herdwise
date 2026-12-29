import { describe, expect, it } from "bun:test";

import { startCard } from "./cards.ts";
import type { Config } from "./config.ts";
import { BoardDb } from "./db.ts";
import { owedStep } from "./flows.ts";
import { Hlc } from "./journal.ts";
import type { Mux } from "./mux/mux.ts";
import { resumeRun, RunCoordinator, runState, type RunPorts } from "./run.ts";
import { owedPrompt, recordPromptFailed, resendPrompt } from "./start-prompt.ts";
import type { EngineSnapshot } from "./state-engine.ts";

const TIMED_OUT = "hc terminal.send: timed out after 20000ms";
const noWait = async () => {};
const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};

/** An hc-like agent: idle at its prompt with a turn counter, whose `send` fails while `failing` is set. */
function world(opts: { turn?: number | null } = {}) {
  const db = new BoardDb(":memory:");
  const card = db.createCard({ title: "ship it", spec: "the whole spec", repoPath: "/repo", baseRef: "main", status: "ready" });
  const run = db.createRun({ repoPath: "/repo", cardIds: [card.id], foldInCap: 0 });
  const agent = { status: "idle", turn: opts.turn === null ? undefined : (opts.turn ?? 3), failing: TIMED_OUT as string | null, sends: [] as string[], shell: false };
  const herdr = {
    createWorktree: async (o: { branch: string }) => ({ checkoutPath: `/wt/${o.branch}`, branch: o.branch, workspaceId: "hc", tabId: "hc", paneId: "t5", alreadyOpen: false }),
    getPane: async () => ({}),
    startAgent: async () => {},
    getAgent: async () => ({ interactive_ready: true, agent: "claude", agent_status: agent.status, turn: agent.turn }),
    promptAgent: async (o: { text: string }) => {
      agent.sends.push(o.text);
      // The pane reads `idle` while the send hangs, so the poll moves the card on before the failure.
      if (agent.failing) {
        db.setStatus(card.id, "working", "agent idle");
        throw new Error(agent.failing);
      }
      agent.status = "working";
      return true;
    },
    sendPaneKeys: async () => {},
  } as unknown as Mux;
  const cfg = { boardAgentKind: "claude", boardMaxAgents: 2, boardBranchPrefix: "board/" } as Config;
  const calls: string[] = [];
  const ports = {
    lead: { check: async () => (calls.push("check"), { decision: "halt", reason: "judged" }) },
    start: (id: string) => startCard(db, herdr, cfg, id, { sleep: noWait }),
    resendPrompt: (id: string, paneId: string, owed: Parameters<typeof resendPrompt>[4]) => resendPrompt(db, herdr, id, paneId, owed, noWait),
    prompt: async () => void calls.push("prompt"),
    direct: () => false,
    freeSlots: () => 3,
    reviewing: () => false,
    gateCommand: () => null,
    brief: async () => ({ title: "ship it", spec: null, acceptance: [], worktree: "/wt", base: "main" }),
    stat: async () => "a.ts | 1 +",
    report: async () => null,
  } as unknown as RunPorts;
  const coord = new RunCoordinator(db, ports);
  const tick = async (n = 3) => {
    for (let i = 0; i < n; i++) {
      const pane = { paneId: "t5", status: agent.status };
      coord.update({ agents: agent.shell ? [] : [pane], shellPanes: agent.shell ? [pane] : [], workspaces: [], tabs: [], bridge: "connected" } as unknown as EngineSnapshot);
      await flush();
    }
  };
  const count = (type: string) => db.listEvents(card.id, 200).filter((e) => e.type === type).length;
  const state = () => runState(db.getRun(run.id)!, [{ card: db.getCard(card.id)!, events: db.listEvents(card.id, 200) }]);
  /** The lot started the card, its first prompt expired, and the pane's `idle` moved the card on. */
  const failStart = async () => {
    await tick();
    expect(state()).toBe("halted");
    expect(agent.sends).toHaveLength(1);
    expect(db.getCard(card.id)!.status).toBe("working");
  };
  const resume = () => resumeRun(db, db.getRun(run.id)!);
  return { db, card, run, agent, herdr, calls, tick, count, state, failStart, resume };
}

describe("a first prompt that never went out (send expired), then the lot resumed", () => {
  it("sends the whole prompt to the agent already open, once", async () => {
    const w = world();
    await w.failStart();
    await w.tick();
    expect(w.agent.sends).toHaveLength(1); // held: nothing before the resume
    w.agent.failing = null;
    expect(w.resume()).toBe(1);
    await w.tick();
    expect(w.agent.sends).toHaveLength(2);
    expect(w.agent.sends[1]).toBe(w.agent.sends[0]!);
    expect(w.agent.sends[1]).toContain("the whole spec");
    expect(w.count("card.prompted")).toBe(1);
    expect(w.db.listSessions(w.card.id)).toHaveLength(1);
    w.agent.status = "idle";
    await w.tick();
    expect(w.agent.sends).toHaveLength(2);
  });

  it("halts again when the send fails again, and the next resume retries", async () => {
    const w = world();
    await w.failStart();
    w.resume();
    await w.tick();
    expect(w.agent.sends).toHaveLength(2);
    expect(w.state()).toBe("halted");
    w.agent.failing = null;
    w.resume();
    await w.tick();
    expect(w.agent.sends).toHaveLength(3);
    expect(w.count("card.prompted")).toBe(1);
  });

  it("an agent prompted by hand meanwhile is not prompted again", async () => {
    const w = world();
    await w.failStart();
    w.db.recordEvent(w.card.id, "card.prompted", { chars: 3, followUp: true });
    w.resume();
    await w.tick();
    expect(w.agent.sends).toHaveLength(1);
  });

  it("an agent that ran a turn since the failure got something: its work is judged, nothing is resent", async () => {
    const w = world();
    await w.failStart();
    w.agent.turn = 4;
    w.resume();
    await w.tick();
    expect(w.agent.sends).toHaveLength(1);
    expect(w.calls).toEqual(["check"]);
  });

  it("a dialog, or an agent at work: nothing is typed", async () => {
    for (const status of ["blocked", "working"]) {
      const w = world();
      await w.failStart();
      w.agent.status = status;
      w.resume();
      await w.tick();
      expect(w.agent.sends).toHaveLength(1);
    }
  });

  it("no turn counter (herdr 0.9), or no agent left in the pane: halted with the reason, nothing typed", async () => {
    const old = world({ turn: null });
    await old.failStart();
    old.resume();
    await old.tick();
    expect(old.agent.sends).toHaveLength(1);
    expect(old.state()).toBe("halted");

    const gone = world();
    await gone.failStart();
    gone.agent.shell = true;
    gone.resume();
    await gone.tick();
    expect(gone.agent.sends).toHaveLength(1);
    expect(gone.state()).toBe("halted");
  });
});

describe("owedPrompt", () => {
  const kept = { id: 5, type: "card.prompt_kept", payload: { prompt: "P", turn: 2 } };
  it("is the last failed first prompt, until one went out, a session opened or the card landed", () => {
    expect(owedPrompt([kept])).toEqual({ id: 5, prompt: "P", turn: 2 });
    expect(owedPrompt([{ id: 6, type: "card.status", payload: { to: "working" } }, kept])).not.toBeNull();
    for (const e of [
      { id: 6, type: "card.prompted", payload: {} },
      { id: 6, type: "session.opened", payload: {} },
      { id: 6, type: "card.status", payload: { to: "review" } },
    ])
      expect(owedPrompt([e, kept])).toBeNull();
    // A pipeline step's prompt is `startCard`'s to resume, not this agent's.
    expect(owedPrompt([{ ...kept, payload: { prompt: "P", step: 1 } }])).toBeNull();
  });
});

describe("a prompt from another machine", () => {
  const REPO = "/r/shared";
  const board = () => {
    const db = new BoardDb(":memory:");
    db.setRepoShare(REPO, "origin");
    return db;
  };
  const [ca, cb] = [new Hlc("aaaaaaaaaaaa"), new Hlc("bbbbbbbbbbbb")];

  it("is never resent: not from the failure a peer shares, nor from a forged kept prompt", () => {
    const [a, b] = [board(), board()];
    const card = a.createCard({ title: "c", repoPath: REPO });
    // What an older version shared, and what a forged journal could say.
    a.recordEvent(card.id, "card.start_failed", { stage: "agent.prompt", error: "x", prompt: "THEIRS", turn: 1 });
    const lines = a.journalOutbox(REPO, ca, "alice@x.io");
    const failed = lines.find((l) => l.event.fields.type === "card.start_failed")!;
    const forged = { ...failed, event: { ...failed.event, hlc: ca.next(), fields: { ...failed.event.fields, type: "card.prompt_kept", payload: { prompt: "THEIRS", turn: 1 } } } };
    b.applyJournal(REPO, [...lines, forged], cb);
    expect(b.listEvents(card.id).some((e) => e.type === "card.start_failed")).toBe(true);
    expect(owedPrompt(b.listEvents(card.id))).toBeNull();
  });

  it("a pipeline step a peer failed is resumed without their prompt", () => {
    const [a, b] = [board(), board()];
    const card = a.createCard({ title: "c", repoPath: REPO });
    a.recordEvent(card.id, "card.start_failed", { stage: "pipeline", step: 1, role: "r", prompt: "THEIRS", error: "x" });
    b.applyJournal(REPO, a.journalOutbox(REPO, ca, "alice@x.io"), cb);
    expect(owedStep(b.listEvents(card.id))).toEqual({ index: 1, prompt: null });
  });

  it("the prompt kept here is not shared, and stays owed here", () => {
    const db = board();
    const card = db.createCard({ title: "c", repoPath: REPO });
    recordPromptFailed(db, card.id, Object.assign(new Error("x"), { turnBefore: 4 }), "MINE");
    expect(owedPrompt(db.listEvents(card.id))).toMatchObject({ prompt: "MINE", turn: 4 });
    expect(JSON.stringify(db.journalOutbox(REPO, ca, "a@x"))).not.toContain("MINE");
  });
});
