import { describe, expect, it } from "bun:test";

import type { CardView } from "./cards.ts";
import { cardsSummary, everyCard, projectSummary } from "./cards-summary.ts";

const NOW = 100 * 24 * 3600 * 1000;
const card = (id: string, extra: Partial<CardView> = {}): CardView =>
  ({ id, title: id, status: "done", spec: null, acceptance: [], rawInput: null, repoPath: "/r", parentId: null, dependsOn: null, phaseId: null, updatedAt: NOW - 1000, ...extra }) as CardView;
const ids = (cards: { id: string }[]) => cards.map((c) => c.id).sort();

describe("cardsSummary", () => {
  it("keeps the finished cards open work still needs, and only those", () => {
    // Ten old done steps crowd the newest-five slot, so every other one is kept for a reason of its own.
    const filler = Array.from({ length: 10 }, (_, i) => card(`f${i}`, { updatedAt: 1000 - i }));
    const old = { updatedAt: 0 };
    const cards = [
      ...filler,
      card("dep", old), // what an unfinished card waits on
      card("box", old), // a finished container with an unfinished step
      card("sib", { ...old, parentId: "box" }), // that step's finished sibling
      card("live", { status: "ready", parentId: "box", dependsOn: "dep" }),
      card("open", { ...old, phaseId: "p-open" }), // a step of an open phase
      card("shut", { ...old, phaseId: "p-shut" }), // a step of a validated phase: gone
      card("lonebox", old), // a finished container whose steps are all gone: gone with them
      card("lonestep", { ...old, parentId: "lonebox" }),
      card("openbox", { status: "backlog" }), // an unfinished container whose steps are all done
      card("kid", { ...old, parentId: "openbox" }),
    ];
    const { cards: kept, counts } = cardsSummary(cards, new Set(["p-open"]), NOW);
    expect(ids(kept)).toEqual(["box", "dep", "f0", "f1", "f2", "f3", "f4", "kid", "live", "open", "openbox", "sib"]);
    expect(counts.delivered).toBe(0); // all of it older than a week
    // Containers are not steps — "box" and "lonebox" are counted by nothing per repo.
    expect(counts.doneByRepo).toEqual({ "/r": 16 });
    expect(counts.doneByPhase).toEqual({ "p-open": 1, "p-shut": 1 });
  });

  it("keeps the newest five per repo, not five overall", () => {
    const cards = ["/a", "/b"].flatMap((r) => Array.from({ length: 6 }, (_, i) => card(`${r}${i}`, { repoPath: r, updatedAt: i })));
    expect(cardsSummary(cards, new Set(), NOW).cards).toHaveLength(10);
  });

  it("keeps every step finished this week — the Board's Fini column lists them all", () => {
    const cards = Array.from({ length: 8 }, (_, i) => card(`w${i}`, { updatedAt: NOW - i * 3600_000 }));
    const { cards: kept, counts } = cardsSummary(cards, new Set(), NOW);
    expect(kept).toHaveLength(8);
    expect(counts.delivered).toBe(8);
  });

  it("a finished card carries only what a list shows of it; an unfinished one keeps the rest", () => {
    const extra = { spec: "# Goal", acceptance: ["a"], branch: "b", capability: "c", manualChecks: [{ id: "s1", text: "t" }], checkVerdicts: {}, session: { id: "s" }, sessionCount: 2, tag: "ui", assignee: "a@x", claim: null } as unknown as Partial<CardView>;
    const [done, live] = cardsSummary([card("d", extra), card("l", { ...extra, status: "ready" })], new Set(), NOW).cards;
    expect(done).toEqual({ id: "d", title: "d", status: "done", repoPath: "/r", updatedAt: NOW - 1000, tag: "ui", assignee: "a@x" } as never);
    expect(live).toMatchObject({ specLine: "Goal", acceptanceCount: 1, branch: "b", sessionCount: 2, claim: null });
  });
});

describe("everyCard", () => {
  it("a finished card keeps its own template and flow — the assistant's roadmap names them", () => {
    const [c] = everyCard([card("d", { templateId: "t", pipelineId: "f", branch: "b" } as Partial<CardView>)], NOW).cards;
    expect(c).toMatchObject({ templateId: "t", pipelineId: "f" });
    expect(c).not.toHaveProperty("branch");
  });
});

describe("projectSummary", () => {
  const scope = {
    closedPhaseIds: new Set(["shut"]),
    lots: [
      { id: "over", phaseId: "shut", finished: true },
      { id: "waiting", phaseId: "shut", finished: false },
      { id: "nophase", phaseId: null, finished: true },
    ],
    cited: new Set(["cited"]),
  };
  const cards = [
    card("loose"),
    card("current", { phaseId: "open" }),
    card("gone", { phaseId: "shut", runId: "over" }),
    card("prWaits", { phaseId: "shut", runId: "waiting" }), // its lot's PR is not merged: a running lot
    card("looseLot", { phaseId: "shut", runId: "nophase" }), // shown with the lots of no phase
    card("cited", { phaseId: "shut" }), // the open objective names it
    card("before", { phaseId: "shut" }),
    card("live", { status: "ready", phaseId: "shut", dependsOn: "before" }),
    card("goneBox", { phaseId: "shut" }),
    card("goneStep", { phaseId: "shut", parentId: "goneBox" }),
    card("openBox", { status: "backlog" }), // unfinished, all its steps validated: still a container
    card("openStep", { phaseId: "shut", parentId: "openBox" }),
  ];

  it("leaves out only the validated phases' steps the page shows nowhere else, and still counts them", () => {
    const { cards: kept, counts } = projectSummary(cards, scope, NOW);
    expect(ids(kept)).toEqual(["before", "cited", "current", "live", "loose", "looseLot", "openBox", "openStep", "prWaits"]);
    expect(counts.doneByPhase).toEqual({ open: 1, shut: 7 });
  });

  it("a finished card says its lot, what it follows and its age, never its text", () => {
    const one = card("x", { runId: "r", dependsOn: "y", statusSince: 5, spec: "long" } as Partial<CardView>);
    expect(projectSummary([one], scope, NOW).cards[0]).toEqual({ id: "x", title: "x", status: "done", repoPath: "/r", updatedAt: NOW - 1000, runId: "r", dependsOn: "y", statusSince: 5 } as never);
  });

  it("everyCard leaves none out", () => {
    expect(everyCard(cards, NOW).cards).toHaveLength(cards.length);
  });
});
