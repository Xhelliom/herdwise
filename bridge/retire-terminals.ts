import type { BoardDb, Card } from "./db.ts";
import type { Mux, OwnTerminal } from "./mux/mux.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import { isUnknownPane } from "./worktree-sweep.ts";

// ─────────────────────────────────────────────────────────────────────────────
// hc keeps a finished terminal until `rm`, and the snapshot only carries live ones — so nothing that
// closes panes from it ever drops them. This does, for what the board itself opened.
// ─────────────────────────────────────────────────────────────────────────────

/** The tabs of the board's own agents: a new one replaces the old. */
const ROLE_TAB = /^collie-(lead|copilot|help|orch-.+)$/;
const CARD_TAB = /^collie-([0-9a-f]{8}-[0-9a-f-]{27})$/;

const filed = (c: Card): boolean => c.status === "done" || c.status === "archived";

export interface RetireDeps {
  getCard: (id: string) => Card | null;
  cardOfPane: (paneId: string) => string | null;
}

/**
 * The finished terminals to remove: a card's once every card it served is filed (an open card's tells
 * what happened), a role agent's once a live one sits in the same tab. Anything else stays.
 */
export function retirable(terminals: OwnTerminal[], deps: RetireDeps): string[] {
  const liveTabs = new Set(terminals.filter((t) => t.state === "live").map((t) => t.tab));
  return terminals
    .filter((t) => {
      if (t.state !== "finished") return false;
      const ids = [t.tab?.match(CARD_TAB)?.[1], deps.cardOfPane(t.paneId)].filter((id): id is string => !!id);
      if (ids.length) return ids.every((id) => { const c = deps.getCard(id); return !!c && filed(c); });
      return !!t.tab && ROLE_TAB.test(t.tab) && liveTabs.has(t.tab);
    })
    .map((t) => t.paneId);
}

const EVERY_MS = 60_000;

/** An `engine.onUpdate` consumer: no timer of its own, at most one listing a minute. */
export function retireHook(db: BoardDb, herdr: Mux, now: () => number = Date.now): (snap: EngineSnapshot) => void {
  let last = -Infinity;
  const sweep = async (): Promise<void> => {
    const terminals = (await herdr.ownTerminals?.()) ?? [];
    const gone = retirable(terminals, {
      getCard: (id) => db.getCard(id),
      cardOfPane: (id) => (db.openSessionByPane(id) ?? db.lastSessionByPane(id))?.cardId ?? null,
    });
    for (const paneId of gone) {
      await herdr.closePane(paneId).catch((err) => {
        if (!isUnknownPane(err)) console.warn(`[terminals] removing ${paneId} failed: ${(err as Error).message}`);
      });
    }
  };
  return (snap) => {
    if (snap.bridge === "disconnected" || now() - last < EVERY_MS) return;
    last = now();
    void sweep().catch((err) => console.warn(`[terminals] listing failed: ${(err as Error).message}`));
  };
}
