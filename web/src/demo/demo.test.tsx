import { render, screen } from "@testing-library/react";

import { server } from "@/test/setup";
import { demoHandlers } from "./handlers";

beforeEach(() => server.use(...demoHandlers()));

const json = (path: string, init?: RequestInit) => fetch(path, { headers: { "content-type": "application/json" }, ...init }).then((r) => r.json());

type Json = Record<string, unknown>;

describe("the playable demo", () => {
  it("starts on the board, with its banner and the invented project's cards", async () => {
    window.history.replaceState(null, "", "/board");
    const { DemoApp } = await import("./app");
    render(<DemoApp />);
    expect(await screen.findByText("Sync queue for saved spots")).toBeInTheDocument();
    expect(screen.getByText(/Demo — made-up data/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Install Herdwise" })).toHaveAttribute("href", expect.stringContaining("github.com"));
  });

  it("keeps a created card, a move and a comment in memory", async () => {
    const { card } = await json("/api/cards", { method: "POST", body: JSON.stringify({ title: "Tide alarm", status: "backlog" }) });
    await json(`/api/cards/${card.id}`, { method: "PATCH", body: JSON.stringify({ status: "ready" }) });
    await json(`/api/cards/${card.id}/comments`, { method: "POST", body: JSON.stringify({ text: "On it" }) });
    const { cards } = await json("/api/cards");
    expect(cards.find((c: { id: string }) => c.id === card.id)).toMatchObject({ title: "Tide alarm", status: "ready" });
    expect((await json(`/api/cards/${card.id}`)).card.status).toBe("ready");
    expect((await json(`/api/cards/${card.id}/comments`)).comments.map((c: { text: string }) => c.text)).toEqual(["On it"]);
  });

  it("answers what it cannot simulate with the installed app", async () => {
    const res = await fetch("/api/update/apply", { method: "POST" });
    expect(res.status).toBe(501);
    expect((await res.json()).error).toBe("Available in the installed app");
  });

  it("gives each agent and the orchestrator a real thread, and keeps a reply in memory", async () => {
    for (const pane of ["w1:p1", "w1:p2", "w1:p4"]) {
      const { entries } = await json(`/api/pane/${encodeURIComponent(pane)}/history?limit=40`);
      expect(entries.length).toBeGreaterThanOrEqual(3);
      expect(entries.some((e: { parts: { kind: string }[] }) => e.parts.some((p) => p.kind === "tool"))).toBe(true);
    }
    await json("/api/pane/w1:p4/reply", { method: "POST", body: JSON.stringify({ text: "National", submit: true }) });
    const { entries } = await json("/api/pane/w1:p4/history?limit=40");
    expect(entries.at(-1)).toMatchObject({ role: "user", parts: [{ text: "National" }] });
  });

  it("lists delivered cards in the recette, and a verdict stays in memory", async () => {
    const { groups } = await json("/api/recette?all=1");
    const entries = groups.flatMap((g: { entries: Json[] }) => g.entries) as { state: string; cardId: string; steps: { id: string; verdict: unknown }[] }[];
    expect(new Set(entries.map((e) => e.state))).toEqual(new Set(["todo", "ok", "ko"]));
    const todo = entries.find((e) => e.state === "todo")!;
    await json(`/api/cards/${todo.cardId}/checks/${todo.steps[0].id}`, { method: "POST", body: JSON.stringify({ status: "ko", note: "Too slow" }) });
    const after = (await json("/api/recette?all=1")).groups.flatMap((g: { entries: Json[] }) => g.entries).find((e: { cardId: string }) => e.cardId === todo.cardId);
    expect(after.steps[0].verdict).toMatchObject({ status: "ko", note: "Too slow" });
  });

  it("fills the bell with a varied history, unread first, and reads it in memory", async () => {
    const { entries } = await json("/api/notifications/log");
    expect(new Set(entries.map((e: { status: string }) => e.status))).toEqual(new Set(["blocked", "done", "note"]));
    expect(entries.some((e: { fact?: { kind: string } }) => e.fact?.kind === "lotDone")).toBe(true);
    expect((await json("/api/snapshot")).notifications.count).toBeGreaterThan(0);
    await json("/api/notifications/log/read-all", { method: "POST" });
    expect((await json("/api/snapshot")).notifications.count).toBe(0);
  });

  it("lists readable docs and one image deliverable", async () => {
    const index = await json("/api/docs");
    const paths = index.rubrics.flatMap((r: { docs: { path: string }[] }) => r.docs.map((d) => d.path));
    expect(paths).toEqual(expect.arrayContaining(["README.md", "docs/guide.md", "docs/plan/phase-1-offline-first.md", ".adr/0001-cache-tides-in-indexeddb.md"]));
    expect((await json("/api/docs/file?path=README.md")).text).toContain("# Tidewatch");
    const { deliverables } = await json(`/api/cards/1fa58653-c998-441b-8ac2-6a4b4e654b57/deliverables`);
    expect(deliverables[0]).toMatchObject({ mime: "image/png" });
    const img = await fetch(`/api/cards/1fa58653-c998-441b-8ac2-6a4b4e654b57/deliverables/${deliverables[0].name}`);
    expect(img.headers.get("content-type")).toBe("image/png");
  });
});
