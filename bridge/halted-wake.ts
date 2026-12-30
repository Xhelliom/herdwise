// A halted lot wakes its orchestrator until somebody resumes it (incident 22/11: the one wake left
// while the orchestrator's pane was being relaunched, and the lot sat halted 25 h). The wake counts as
// delivered only once promptAndConfirm saw it land; it is journaled then (`run.halt_told`, null card),
// and the next one is due at once on a new halt, else 30 min later, then 1 h, 2 h, 4 h, 8 h, then once a
// day — counted from the journal since the newest halt, so a bridge restart re-announces what was
// never heard and keeps the pace of what was. Hung off
// engine.onUpdate, throttled here: no timer of its own. No orchestrator: the bell already rang
// (board-notify.ts, ADR 0011), nothing more.

import type { BoardDb, Card, Run } from "./db.ts";
import type { Mux } from "./mux/mux.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import { lotRecipient } from "./orchestrator.ts";
import { promptAndConfirm } from "./cards.ts";
import { heldHalts } from "./run.ts";
import { cardRef, plannerLot, PLANNER_NO_RIGHT, resumeAdvice } from "./orchestrator-nudge.ts";
import { MAX_SENTENCE, terminalLine } from "./paste.ts";

/** The first reminder of a lot still halted. */
export const REMIND_MS = 30 * 60_000;
/** The wait after the 1st, 2nd… heard wake of one halt; the last one repeats. */
const REMIND_STEPS_MS = [1, 2, 4, 8, 16, 48].map((n) => n * REMIND_MS);
/** How often the open lots are read: a halt is not a 1.5 s matter. */
const SCAN_MS = 30_000;

const hhmm = (ts: number) => new Date(ts).toISOString().slice(11, 16);

/** The wake for a lot halted on `held`; `planner`: for the orchestrator of another repo that prepared it. Pure. */
export function haltMessage(run: Run, held: { card: Card; reason: string; ts: number }[], planner = false): string {
  const since = Math.min(...held.map((h) => h.ts));
  return [
    `Le lot ${planner ? plannerLot(run) : `« ${terminalLine(run.name) || "sans nom"} » (${terminalLine(run.id)})`} est arrêté depuis ${hhmm(since)} UTC et personne ne l'a repris :`,
    ...held.map((h) => `- ${cardRef(h.card)} : ${terminalLine(h.reason, MAX_SENTENCE)}`),
    ...(planner ? ["Tu l'avais préparé : parles-en à l'opérateur, ton travail qui en dépend attend.", PLANNER_NO_RIGHT] : [resumeAdvice(run.id)]),
  ].join("\n");
}

export class HaltedWaker {
  private lastScan = -Infinity;
  /** Runs whose wake is being typed: a slow confirmation is not sent twice. */
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly db: BoardDb,
    private readonly herdr: Mux,
    private readonly now: () => number = Date.now,
    private readonly confirm: (herdr: Mux, paneId: string, text: string) => Promise<boolean> = promptAndConfirm,
  ) {}

  update(snap: EngineSnapshot): void {
    if (snap.bridge === "disconnected") return;
    const now = this.now();
    if (now - this.lastScan < SCAN_MS) return;
    this.lastScan = now;
    for (const run of this.db.listOpenRuns()) {
      if (this.inFlight.has(run.id)) continue;
      const halts = heldHalts(this.db, run);
      if (!halts.length) continue;
      // Due: this halt never heard, or the reminder's time.
      const told = this.db.haltTold(run.id, Math.max(...halts.map((h) => h.id)));
      if (told && now - told.ts < REMIND_STEPS_MS[Math.min(told.count, REMIND_STEPS_MS.length) - 1]!) continue;
      const to = lotRecipient(snap, this.db, run);
      if (!to) continue;
      const { paneId, planner } = to; // the bell, as for any stop nobody can hear
      // Ready = at rest: a pane being relaunched (unknown) or busy is asked again on a later scan.
      const status = snap.agents.find((a) => a.paneId === paneId)?.status;
      if (status !== "idle" && status !== "done") continue;
      const held = halts.flatMap((h) => {
        const card = h.cardId ? this.db.getCard(h.cardId) : null;
        return card ? [{ card, reason: (h.payload as { reason?: string }).reason ?? "le lead n'a pas pu la mener au bout", ts: h.ts }] : [];
      });
      this.inFlight.add(run.id);
      void this.confirm(this.herdr, paneId, haltMessage(run, held, planner))
        .then((ok) => ok && this.db.recordRunEvent(null, "run.halt_told", { runId: run.id }))
        .catch((err) => console.warn(`[orchestrator] halted-lot wake failed: ${(err as Error).message}`))
        .finally(() => this.inFlight.delete(run.id));
    }
  }
}
