import { afterEach, describe, expect, it, vi } from "vitest";
import { boardRouteLoader, forgetProjectSettled, homeLoader, orchestratorConversation, projectLoader, roadmapLoader } from "./board-loaders";
import type { OrchestratorState } from "./board";

// The home screen never reads the facts, and they are the heaviest thing on its poll: its loader must not ask.
function stubFetch() {
  const urls: string[] = [];
  vi.stubGlobal("fetch", (url: string) => {
    urls.push(url);
    const body = url.includes("/api/project/facts") ? { facts: [{ cardId: "c1" }] } : { cards: [] };
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
  });
  return urls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  forgetProjectSettled();
});

describe("home vs board loader", () => {
  it("the home loader never requests /api/project/facts", async () => {
    const urls = stubFetch();
    const data = await (await homeLoader()).board;
    expect(urls.some((u) => u.includes("/api/project/facts"))).toBe(false);
    expect(data.facts).toBeUndefined();
  });

  it("defers the cards only on a cold start: once a list is known a poll hands <Await> data, not a promise", async () => {
    stubFetch();
    await (await homeLoader()).board;
    expect((await homeLoader()).board).not.toBeInstanceOf(Promise);
  });

  it("the board loader still requests the facts and returns them by card id", async () => {
    const urls = stubFetch();
    const data = await boardRouteLoader();
    expect(urls.some((u) => u.includes("/api/project/facts"))).toBe(true);
    expect(data.facts?.c1).toBeDefined();
  });
});

describe("board route loader", () => {
  it("asks for cards, facts, phases and templates — none of the project page's layer", async () => {
    const urls = stubFetch();
    await boardRouteLoader({ request: new Request("http://x/board?repo=/r") });
    for (const path of ["/api/cards", "/api/project/facts", "/api/phases", "/api/templates"]) {
      expect(urls.some((u) => u.includes(path)), path).toBe(true);
    }
    for (const path of ["lots", "runs", "roadmap", "orchestrator", "flows", "history", "memory"]) {
      expect(urls.some((u) => u.includes(path)), path).toBe(false);
    }
  });
});

describe("project loader", () => {
  it("sends the repo's requests without waiting for cards and facts, and memory with history", async () => {
    const urls: string[] = [];
    let releaseCards!: () => void;
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    vi.stubGlobal("fetch", (url: string) => {
      urls.push(url);
      if (url.includes("/api/cards")) return new Promise<Response>((r) => (releaseCards = () => r(json({ cards: [] }))));
      if (url.includes("/api/orchestrator?")) return Promise.resolve(json({ paneId: "p1" }));
      return Promise.resolve(new Response("nope", { status: 500 }));
    });
    const pending = projectLoader({ request: new Request("http://x/project?repo=/r") });
    await vi.waitFor(() => {
      for (const path of ["/api/phases", "/api/runs", "/api/roadmap", "/api/orchestrator?", "/api/templates", "/api/flows", "history", "memory"]) {
        expect(urls.some((u) => u.includes(path)), path).toBe(true);
      }
    });
    releaseCards();
    // A failed project fetch still degrades to "none", not an error page.
    const data = await pending;
    expect(data.error).toBe(false);
    expect(data).toMatchObject({ phases: [], lots: [], roadmap: null, orchestratorEntries: [], orchestratorMemory: null, templates: null, flows: null });
  });
});

describe("project loader, which repo", () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  function stubRepos(repos: () => Promise<Response>) {
    vi.stubGlobal("fetch", (url: string) => (url.includes("/api/repos") ? repos() : Promise.resolve(json({ cards: [] }))));
  }
  const load = (repo: string) => projectLoader({ request: new Request(`http://x/board/project?repo=${repo}`) });

  it("an unknown repo throws a 404 for the route's error screen", async () => {
    stubRepos(() => Promise.resolve(json({ repos: [{ path: "/r" }] })));
    await expect(load("/nope")).rejects.toMatchObject({ status: 404 });
  });

  it("a known repo whose list arrives late waits for it, and never errors", async () => {
    let release!: () => void;
    stubRepos(() => new Promise((r) => (release = () => r(json({ repos: [{ path: "/r" }] })))));
    let settled = false;
    const pending = load("/r").finally(() => (settled = true));
    await vi.waitFor(() => expect(release).toBeDefined());
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false); // still loading, not an error
    release();
    await expect(pending).resolves.toHaveProperty("phases");
  });

  it("a list that cannot be read never makes the repo unknown", async () => {
    stubRepos(() => Promise.resolve(new Response("down", { status: 500 })));
    await expect(load("/r")).resolves.toHaveProperty("phases");
  });
});

// Audit perf #7: a poll tick on the project page follows the cards, facts, lots and orchestrator — not what only moves on an action.
describe("project loader, poll tick", () => {
  it("asks again for the roadmap and memory only when the orchestrator's state says they moved", async () => {
    let urls: string[] = [];
    const orch = { paneId: "p1", memoryUpdatedAt: 1, roadmapRevision: 1 };
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    vi.stubGlobal("fetch", (url: string) => {
      urls.push(url);
      if (url.includes("/api/orchestrator?")) return Promise.resolve(json(orch));
      if (url.includes("/api/orchestrator/memory")) return Promise.resolve(json({ memory: { note: `n${orch.memoryUpdatedAt}`, updatedAt: orch.memoryUpdatedAt } }));
      if (url.includes("/api/roadmap")) return Promise.resolve(json({ roadmap: { repoPath: "/r", vision: "", items: [], revision: orch.roadmapRevision } }));
      if (url.includes("/api/templates")) return Promise.resolve(json({ templates: [] }));
      if (url.includes("/api/flows")) return Promise.resolve(json({ flows: [] }));
      if (url.includes("/api/repos")) return Promise.resolve(json({ repos: [{ path: "/r" }] }));
      return Promise.resolve(json({ cards: [], facts: [], phases: [], runs: [], entries: [], available: true }));
    });
    const load = () => projectLoader({ request: new Request("http://x/project?repo=/r") });
    const paths = () => urls.map((u) => u.split("?")[0]).sort();

    await load();
    urls = [];
    const tick = await load();
    expect(paths()).toEqual(["/api/cards", "/api/orchestrator", "/api/pane/p1", "/api/pane/p1/history", "/api/phases", "/api/project/facts", "/api/runs"]);
    expect(tick.roadmap?.revision).toBe(1);
    expect(tick.orchestratorMemory?.note).toBe("n1");
    expect(tick.templates).toEqual({ templates: [] });

    // The orchestrator, from the page's chat, writes the roadmap and its memory: the next tick shows them.
    orch.roadmapRevision = 2;
    orch.memoryUpdatedAt = 2;
    urls = [];
    const after = await load();
    expect(urls.some((u) => u.startsWith("/api/roadmap"))).toBe(true);
    expect(urls.some((u) => u.startsWith("/api/orchestrator/memory"))).toBe(true);
    expect(after.roadmap?.revision).toBe(2);
    expect(after.orchestratorMemory?.note).toBe("n2");

    // A change of template from the page forgets them: the next load reads the templates and flows again.
    forgetProjectSettled();
    urls = [];
    await load();
    expect(urls.some((u) => u.startsWith("/api/templates"))).toBe(true);
    expect(urls.some((u) => u.startsWith("/api/flows"))).toBe(true);
  });
});

// Audit perf #4: the list screens read the summary view; the full list only where a screen needs what it leaves out.
describe("which view of the cards", () => {
  const cardsUrl = (urls: string[]) => urls.find((u) => u.startsWith("/api/cards"));
  it("home and an unfiltered Board read the summary; a filtered Board every card without its text; the project page its repo's cards", async () => {
    let urls = stubFetch();
    await (await homeLoader()).board;
    expect(cardsUrl(urls)).toBe("/api/cards?view=summary");
    urls = stubFetch();
    await boardRouteLoader({ request: new Request("http://x/board?repo=/r&status=done") });
    expect(cardsUrl(urls)).toBe("/api/cards?view=summary");
    for (const q of ["tag=x", "origin=auto", "phase=p1", "done=all"]) {
      urls = stubFetch();
      await boardRouteLoader({ request: new Request(`http://x/board?${q}`) });
      expect(cardsUrl(urls), q).toBe("/api/cards?view=summary&done=all");
      expect(urls.find((u) => u.startsWith("/api/project/facts")), q).toBe("/api/project/facts?view=tiles");
    }
    urls = stubFetch();
    await projectLoader({ request: new Request("http://x/project?repo=/r") });
    expect(cardsUrl(urls)).toBe("/api/cards?view=summary&repo=%2Fr");
    // Audit perf #6: the project page reads its own repo's facts, not the whole herd's.
    expect(urls.find((u) => u.startsWith("/api/project/facts"))).toBe("/api/project/facts?view=summary&repo=%2Fr");
    // By person, or with no repo, the page counts over every finished card.
    for (const [q, want] of [["repo=/r&who=me", "&repo=%2Fr&done=all"], ["", "&done=all"]]) {
      urls = stubFetch();
      const data = await projectLoader({ request: new Request(`http://x/project?${q}`) });
      expect(cardsUrl(urls)).toBe(`/api/cards?view=summary${want}`);
      expect(data.counts).toBeUndefined();
      expect(urls.find((u) => u.startsWith("/api/project/facts"))).toContain("view=summary");
    }
  });
});

describe("roadmap loader", () => {
  it("counts each phase's steps from the summary, never the full list", async () => {
    const urls: string[] = [];
    const card = (id: string, extra: object) => ({ id, title: id, repoPath: "/r", position: 0, createdAt: 0, updatedAt: 0, ...extra });
    const bodies: Record<string, unknown> = {
      "/api/roadmap": { roadmap: null },
      "/api/phases": { phases: [{ id: "open", name: "o", goal: "", position: 0, closedAt: null }, { id: "shut", name: "s", goal: "", position: 1, closedAt: 5 }, { id: "bare", name: "b", goal: "", position: 2, closedAt: null }] },
      "/api/goals": { goals: [] },
      // One finished step of each is listed, the other two of "open" only counted; "box" is a container, not a step.
      "/api/cards": {
        cards: [card("d", { status: "done", phaseId: "open" }), card("w", { status: "working", phaseId: "open" }), card("late", { status: "ready", phaseId: "shut" }), card("box", { status: "backlog", phaseId: "open" }), card("kid", { status: "ready", phaseId: "open", parentId: "box" })],
        counts: { delivered: 0, doneByRepo: {}, doneByPhase: { open: 3, shut: 4 } },
      },
    };
    vi.stubGlobal("fetch", (url: string) => {
      urls.push(url);
      return Promise.resolve(new Response(JSON.stringify(bodies[url.split("?")[0]!]), { status: 200 }));
    });
    const { progress } = await roadmapLoader({ request: new Request("http://x/board/roadmap?repo=/r") });
    expect(urls.filter((u) => u.startsWith("/api/cards"))).toEqual(["/api/cards?view=summary"]);
    // A validated phase counts what it delivered: a step filed there afterwards is not part of it.
    expect(progress).toEqual({ open: { done: 3, total: 5 }, shut: { done: 4, total: 4 }, bare: { done: 0, total: 0 } });
  });
});

describe("the summary's finished cards", () => {
  it("come back with every field a full card has, so no screen reads an undefined", async () => {
    vi.stubGlobal("fetch", () =>
      Promise.resolve(new Response(JSON.stringify({ cards: [{ id: "d", title: "d", status: "done", updatedAt: 1 }], counts: { delivered: 1, doneByRepo: {}, doneByPhase: {} } }), { status: 200 })),
    );
    const { cards } = await (await homeLoader()).board;
    expect(cards[0]).toMatchObject({ origin: null, phaseId: null, parentId: null, repoPath: null, tag: null, runtime: null, session: null, assignee: null, claim: null, acceptance: [], copilotBusy: false });
  });
});

describe("the orchestrator's pane does not hold the Project page", () => {
  it("a terminal that does not answer: the page loads anyway, with its last screen", async () => {
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    let pane: () => Promise<Response> = () => Promise.resolve(json({ paneId: "slow1", text: "screen", revision: 3, truncated: false }));
    let reads = 0;
    vi.stubGlobal("fetch", (url: string) => {
      if (url.includes("/history")) return Promise.resolve(json({ available: true, entries: [] }));
      return url.includes("/api/pane/") ? (reads++, pane()) : Promise.resolve(json({ memory: null }));
    });
    const load = () => orchestratorConversation("/r", { paneId: "slow1", memoryUpdatedAt: 1 } as OrchestratorState);
    expect((await load()).orchestratorScreen).toEqual({ text: "screen", revision: 3 });

    pane = () => new Promise(() => {});
    reads = 0;
    const t0 = performance.now();
    expect((await load()).orchestratorScreen).toEqual({ text: "screen", revision: 3 });
    expect((await load()).orchestratorScreen).toEqual({ text: "screen", revision: 3 });
    expect(performance.now() - t0).toBeLessThan(4_000);
    expect(reads).toBe(1); // the second tick waits on the read in flight
  });
});
