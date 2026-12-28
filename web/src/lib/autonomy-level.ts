import type { Autonomy } from "@/lib/board";

// A level is computed from four existing settings, never stored. `stopOnRed` belongs to none: no
// level turns the red stop off or on.
export type AutonomyLevel = "manual" | "careful" | "full";

type Values = Pick<Autonomy, "enabled" | "startWhenIdle" | "maxChain" | "maxLots">;

const FULL_LOTS = 5;

/** What choosing a level writes. Manual leaves the rest alone: `maxLots` also bounds an objective. */
export const LEVEL_PATCH: Record<AutonomyLevel, Partial<Values>> = {
  manual: { enabled: false },
  careful: { enabled: true, startWhenIdle: false, maxChain: 1, maxLots: 1 },
  full: { enabled: true, startWhenIdle: true, maxChain: null, maxLots: FULL_LOTS },
};

export const LEVEL_NAME = { manual: "orch.levelManual", careful: "orch.levelCareful", full: "orch.levelFull" } as const;

/** What pressing a level writes, or null. Pressing Full again only raises the lots at once to its own. */
export function pressPatch(level: AutonomyLevel, a: Values): Partial<Values> | null {
  if (autonomyLevel(a) !== level) return LEVEL_PATCH[level];
  return level === "full" && a.maxLots < FULL_LOTS ? { maxLots: FULL_LOTS } : null;
}

/** The level these values are, or null (« Custom »). Full keeps its name whatever the lots at once. */
export function autonomyLevel(a: Values): AutonomyLevel | null {
  if (!a.enabled) return "manual";
  if (a.startWhenIdle && a.maxChain === null) return "full";
  if (!a.startWhenIdle && a.maxChain === 1 && a.maxLots === 1) return "careful";
  return null;
}
