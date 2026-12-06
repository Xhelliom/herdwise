import { render, screen } from "@testing-library/react";

import { server } from "@/test/setup";
import { demoHandlers } from "./handlers";

beforeEach(() => server.use(...demoHandlers()));

const json = (path: string, init?: RequestInit) => fetch(path, { headers: { "content-type": "application/json" }, ...init }).then((r) => r.json());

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
});
