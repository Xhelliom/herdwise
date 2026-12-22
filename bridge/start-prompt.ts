// A first prompt that never went out (`card.start_failed`, stage `agent.prompt`): the agent is up, at
// rest, and knows nothing of its task. Resuming the lot sends it the same text, once (run.ts).
//
// "Never received" is read off hc's turn counter, not guessed: a send that expired may still have been
// typed. Same counter as before that send = no turn ever ran. Without a counter nothing is resent.

import { promptAndConfirm } from "./cards.ts";
import type { BoardDb } from "./db.ts";
import { whileLaunching } from "./mention-wake.ts";
import type { Mux } from "./mux/mux.ts";

export interface OwedPrompt {
  /** The `card.start_failed` event's id: only a resume newer than it resends. */
  id: number;
  prompt: string;
  /** The agent's turn counter before the send that failed; absent on herdr 0.9. */
  turn?: number;
}

/** The payload a failed first prompt is journaled with: what was to be said, and the turn it was said at. */
export function promptFailed(err: unknown, prompt: string): { stage: "agent.prompt"; error: string; prompt: string; turn?: number } {
  const { message, turnBefore } = err as Error & { turnBefore?: number };
  return { stage: "agent.prompt", error: message, prompt, ...(turnBefore !== undefined ? { turn: turnBefore } : {}) };
}

/** The first prompt still owed to the card's agent, or null. Pure, over a journal listed newest first. */
export function owedPrompt(events: readonly { id?: number; type: string; payload: unknown }[]): OwedPrompt | null {
  const last = events.find((e) => {
    const p = e.payload as { stage?: unknown; to?: unknown } | null;
    return e.type === "card.prompted" || e.type === "session.opened" || (e.type === "card.status" && p?.to === "review") || (e.type === "card.start_failed" && p?.stage === "agent.prompt");
  });
  if (last?.type !== "card.start_failed") return null;
  const p = last.payload as { prompt?: unknown; turn?: unknown };
  return typeof p.prompt === "string" ? { id: last.id ?? 0, prompt: p.prompt, ...(typeof p.turn === "number" ? { turn: p.turn } : {}) } : null;
}

/** Sends it. Throws — the lot halts with the reason — when it cannot go out, or cannot be proven missing. */
export async function resendPrompt(db: BoardDb, herdr: Mux, cardId: string, paneId: string, owed: OwedPrompt, wait?: (ms: number) => Promise<void>): Promise<void> {
  const agent = await herdr.getAgent(paneId);
  if (owed.turn === undefined || typeof agent.turn !== "number") throw new Error("start failed: the first prompt failed, and this engine cannot tell whether the agent got it — look at its pane, then send it by hand");
  if (agent.turn > owed.turn) {
    // It ran a turn since: someone spoke to it. That turn is a landing like any other, for the lead to judge.
    db.setStatus(cardId, "working", "agent working");
    db.setStatus(cardId, "review", "agent done");
    return;
  }
  if (agent.agent_status !== "idle") return; // it moved since the snapshot: the next tick looks again
  let landed: boolean;
  try {
    landed = await whileLaunching(cardId, () => promptAndConfirm(herdr, paneId, owed.prompt, wait));
  } catch (err) {
    db.recordEvent(cardId, "card.start_failed", promptFailed(err, owed.prompt));
    throw new Error(`start failed: agent started but the prompt failed: ${(err as Error).message}`);
  }
  // Typed, landed or not: never a second time.
  db.recordEvent(cardId, "card.prompted", { chars: owed.prompt.length });
  if (!landed) throw new Error("start failed: the prompt was typed but the agent did not take it — look at its pane");
  db.setStatus(cardId, "working", "prompt resent");
}
