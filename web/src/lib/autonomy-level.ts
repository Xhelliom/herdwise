import type { Autonomy } from "@/lib/board";

// A level is computed from four existing settings, never stored. `stopOnRed` belongs to none: no
// level turns the red stop off or on.
export type AutonomyLevel = "manual" | "careful" | "full";

type Values = Pick<Autonomy, "enabled" | "startWhenIdle" | "maxChain" | "maxLots">;

/** What choosing a level writes. Manual leaves the rest alone: `maxLots` also bounds an objective. */
export const LEVEL_PATCH: Record<AutonomyLevel, Partial<Values>> = {
  manual: { enabled: false },
  careful: { enabled: true, startWhenIdle: false, maxChain: 1, maxLots: 1 },
  full: { enabled: true, startWhenIdle: true, maxChain: null, maxLots: 3 },
};

export const LEVEL_NAME = { manual: "orch.levelManual", careful: "orch.levelCareful", full: "orch.levelFull" } as const;

/** The level these values are, or null (« Custom »). Full keeps its name whatever the lots at once. */
export function autonomyLevel(a: Values): AutonomyLevel | null {
  if (!a.enabled) return "manual";
  if (a.startWhenIdle && a.maxChain === null) return "full";
  if (!a.startWhenIdle && a.maxChain === 1 && a.maxLots === 1) return "careful";
  return null;
}
