import { describe, expect, it } from "vitest";

import { autonomyLevel, LEVEL_PATCH, type AutonomyLevel } from "./autonomy-level";

const base = { enabled: false, startWhenIdle: false, maxChain: 1, maxLots: 1 };

describe("autonomyLevel", () => {
  it("reads back every level it writes, from any starting point", () => {
    const starts = [base, { enabled: true, startWhenIdle: true, maxChain: null, maxLots: 7 }];
    for (const level of Object.keys(LEVEL_PATCH) as AutonomyLevel[])
      for (const start of starts) expect(autonomyLevel({ ...start, ...LEVEL_PATCH[level] })).toBe(level);
  });

  it("is manual whatever the other values once off", () => {
    expect(autonomyLevel({ enabled: false, startWhenIdle: true, maxChain: null, maxLots: 5 })).toBe("manual");
  });

  it("keeps full when only the lots at once change", () => {
    expect(autonomyLevel({ ...base, ...LEVEL_PATCH.full, maxLots: 1 })).toBe("full");
  });

  it("is custom for any other combination", () => {
    const on = { ...base, enabled: true };
    expect(autonomyLevel({ ...on, maxChain: 2 })).toBeNull();
    expect(autonomyLevel({ ...on, maxLots: 2 })).toBeNull();
    expect(autonomyLevel({ ...on, startWhenIdle: true })).toBeNull();
    expect(autonomyLevel({ ...on, maxChain: null })).toBeNull();
  });
});
