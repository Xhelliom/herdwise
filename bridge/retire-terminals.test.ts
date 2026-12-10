import { describe, expect, it } from "bun:test";
import type { Card } from "./db.ts";
import { retirable } from "./retire-terminals.ts";

const DONE = "11111111-1111-1111-1111-111111111111";
const OPEN = "22222222-2222-2222-2222-222222222222";
const cards: Record<string, string> = { [DONE]: "done", [OPEN]: "review" };
const run = (terminals: Parameters<typeof retirable>[0], sessions: Record<string, string> = {}) =>
  retirable(terminals, {
    getCard: (id) => (cards[id] ? ({ status: cards[id] } as Card) : null),
    cardOfPane: (id) => sessions[id] ?? null,
  });
const t = (paneId: string, tab: string | null, state = "finished") => ({ paneId, tab, state });

describe("retirable", () => {
  it("takes a filed card's finished terminal, by tab or by session", () => {
    expect(run([t("t1", `collie-${DONE}`), t("t2", null)], { t2: DONE })).toEqual(["t1", "t2"]);
  });

  it("keeps a live one, an open card's, and one an open card also used", () => {
    expect(run([t("t1", `collie-${DONE}`, "live"), t("t2", `collie-${OPEN}`)])).toEqual([]);
    expect(run([t("t3", `collie-${DONE}`)], { t3: OPEN })).toEqual([]);
  });

  it("takes a lead or orchestrator only once a live one replaced it", () => {
    const old = [t("t1", "collie-lead"), t("t2", "collie-orch-app")];
    expect(run(old)).toEqual([]);
    expect(run([...old, t("t3", "collie-lead", "live"), t("t4", "collie-orch-other", "live")])).toEqual(["t1"]);
  });
});
