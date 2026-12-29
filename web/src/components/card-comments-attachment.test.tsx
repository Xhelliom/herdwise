import { describe, expect, it, vi } from "vitest";
import { act, renderHook, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router";

import { server } from "@/test/setup";
import { useAutoScroll } from "@/hooks/use-auto-scroll";
import { CardComments, readingMinutes } from "./card-comments";

const c = (id: number, text: string, as = "person", extra = {}) => ({ id, ts: id, by: null, as, text, mentions: [], ...extra });
const thread = (...comments: unknown[]) => {
  server.use(http.get("/api/cards/c1/comments", () => HttpResponse.json({ comments })));
  render(
    <MemoryRouter>
      <CardComments thread="/api/cards/c1/comments" repoPath={null} />
    </MemoryRouter>,
  );
};
const LONG = "Un pavé. ".repeat(80);

describe("a message's attachment", () => {
  it("shows its title and reading time, and opens the whole Markdown", async () => {
    thread(c(1, "Audit fini.", "agent", { attachment: { title: "Audit complet", text: `## Constats\n\n${"mot ".repeat(400)}\n\n[la carte](/card/k2)` } }));
    const row = await screen.findByRole("button", { name: /Attachment.*Audit complet.*2 min/ });
    expect(screen.queryByText("Constats")).toBeNull();
    await userEvent.click(row);
    expect(await screen.findByRole("dialog", { name: "Audit complet" })).toHaveTextContent("Constats");
    expect(screen.getByRole("link", { name: "la carte" })).toHaveAttribute("href", "/card/k2");
  });

  it("reads at 200 words a minute, one at least", () => {
    expect(readingMinutes("un mot")).toBe(1);
    expect(readingMinutes("mot ".repeat(1000))).toBe(5);
  });
});

describe("an agent's long message", () => {
  it.each(["agent", "orchestrator"])("of an %s is folded, unfolds and folds back", async (as) => {
    thread(c(1, LONG, as));
    const more = await screen.findByRole("button", { name: "Read more" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(more);
    const less = screen.getByRole("button", { name: "Show less" });
    expect(less).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(less);
    expect(screen.getByRole("button", { name: "Read more" })).toBeInTheDocument();
  });

  it("is left whole when short, a person's, or carrying an attachment", async () => {
    thread(c(1, LONG), c(2, "x".repeat(500), "agent"), c(3, LONG, "agent", { attachment: { title: "t", text: "t" } }));
    await screen.findByRole("button", { name: /Attachment/ });
    expect(screen.queryByRole("button", { name: "Read more" })).toBeNull();
  });
});

describe("useAutoScroll hold", () => {
  it("lets the content grow under a reader without jumping to the bottom", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
    const { result, rerender } = renderHook((dep: number) => useAutoScroll({ dep }), { initialProps: 0 });
    const el = document.createElement("div");
    const scrollTo = vi.fn();
    Object.assign(el, { scrollTo });
    Object.defineProperties(el, { scrollHeight: { value: 900 }, clientHeight: { value: 100 } });
    (result.current.scrollRef as { current: HTMLDivElement }).current = el;
    act(() => result.current.hold());
    frames.forEach((f) => f(0));
    rerender(1);
    expect(scrollTo).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
