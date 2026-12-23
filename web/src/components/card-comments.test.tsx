import { describe, expect, it } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";

import { server } from "@/test/setup";
import { closeLightbox, useLightbox } from "@/lib/lightbox";
import { publishIdentities } from "@/lib/identities";
import { MemoryRouter } from "react-router";
import { CardComments, citations, mentionChoices, mentionedEmail, messageParts } from "./card-comments";
import { ProjectThreadButton } from "./project-thread";

const c = (id: number, text: string, as = "person") => ({ id, ts: id, by: null, as, text, mentions: [] });

const H = "a".repeat(64);

describe("CardComments", () => {
  it("shows the thread in order, an agent's marked, and posts at the bottom", async () => {
    let sent: unknown = null;
    server.use(
      http.get("/api/cards/c1/comments", () => HttpResponse.json({ comments: [c(1, "first"), c(2, "on it", "agent")] })),
      http.post("/api/cards/c1/comments", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ comment: c(3, "thanks") }, { status: 201 });
      }),
    );
    render(<CardComments thread="/api/cards/c1/comments" repoPath={null} version={0} />);
    await screen.findByText("on it");
    const items = screen.getAllByRole("listitem");
    expect(items.map((li) => li.querySelector("p")?.firstChild?.textContent)).toEqual(["first", "on it"]);
    // Mine on the right; the agent's on the left, named, never taken for a colleague.
    expect(items[0]!.dataset.mine).toBe("true");
    expect(items[1]!.dataset.mine).toBeUndefined();
    expect(items[1]!.textContent).toContain("Agent");

    await userEvent.type(screen.getByRole("textbox"), "thanks");
    await userEvent.click(screen.getByRole("button", { name: "Send the comment" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(3));
    expect(sent).toEqual({ text: "thanks" });
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("");
  });

  it("signs a phase chief's messages with its name and the agent sign, apart from another agent's", async () => {
    server.use(
      http.get("/api/cards/c1/comments", () =>
        HttpResponse.json({ comments: [{ ...c(1, "Fait : prêt.", "agent"), chiefName: "Léa", chiefPhase: "Hors ligne" }, c(2, "on it", "agent")] }),
      ),
    );
    render(<CardComments thread="/api/cards/c1/comments" repoPath={null} />);
    const [chief, agent] = await screen.findAllByRole("listitem");
    expect(chief!).toHaveTextContent("Léa · Hors ligne");
    expect(chief!.querySelector("[data-agent-sign]")).not.toBeNull();
    // Two agents in a row are two authors: the second is named too.
    expect(agent!).toHaveTextContent("Agent");
    expect(agent!.querySelector("[data-agent-sign]")).toBeNull();
  });

  it("proposes the members after an @ and inserts a handle the bridge resolves", async () => {
    server.use(http.get("/api/cards/c1/comments", () => HttpResponse.json({ comments: [] })));
    const names = {
      "me@corp.io": { name: "Hélène D", initials: "HD", email: "me@corp.io" },
      "bob@corp.io": { name: "Bob Martin", initials: "BM", email: "bob@corp.io" },
      "bobby@corp.io": { name: "Bob Lee", initials: "BL", email: "bobby@corp.io" },
      "eve@corp.io": { name: "Ève Durand", initials: "ED", email: "eve@corp.io" },
    };
    publishIdentities({ "/r": { me: "me@corp.io", people: Object.keys(names), names } });
    render(<CardComments thread="/api/cards/c1/comments" repoPath="/r" version={0} />);
    const box = screen.getByRole("textbox") as HTMLTextAreaElement;
    await userEvent.type(box, "salut @ev");
    await userEvent.click(screen.getByRole("button", { name: "@Ève Durand" }));
    expect(box.value).toBe("salut @Ève ");
    // Two Bobs: the whole name, not a first name that names both — never an email; me is never proposed.
    expect(mentionChoices("", { me: "me@corp.io", people: Object.keys(names), names }).map((m) => m.handle)).toEqual([
      "BobMartin",
      "BobLee",
      "Ève",
    ]);
    publishIdentities({});
  });

  it("a project's thread: a cited card, by its title or its /card/ link, is a link to it", async () => {
    const url = "/api/project/comments?repo=%2Fr";
    server.use(http.get("/api/project/comments", () => HttpResponse.json({ comments: [c(1, "voir Refonte du fil et https://b.ts.net/card/k2 svp")] })));
    const cards = [
      { id: "k1", title: "Refonte du fil" },
      { id: "k2", title: "Bulle projet" },
    ];
    render(
      <MemoryRouter>
        <CardComments thread={url} repoPath="/r" cards={cards} />
      </MemoryRouter>,
    );
    expect((await screen.findByRole("link", { name: "Refonte du fil" })).getAttribute("href")).toBe("/card/k1");
    expect(screen.getByRole("link", { name: "Bulle projet" }).getAttribute("href")).toBe("/card/k2");
  });

  it("a mention reads as the member's name, an old @email local part included", async () => {
    const names = {
      "me@corp.io": { name: "Hélène D", initials: "HD", email: "me@corp.io" },
      "1000000+pipo-dev@users.noreply.github.com": { name: "Pipo Dev", initials: "PD", email: "1000000+pipo-dev@users.noreply.github.com" },
    };
    const ids = { me: "me@corp.io", people: Object.keys(names), names };
    expect(mentionedEmail("1000000+pipo-dev", ids)).toBe("1000000+pipo-dev@users.noreply.github.com");
    expect(mentionedEmail("nobody", ids)).toBeNull();
    expect(messageParts("vu @Pipo, (@agent) a@b")).toEqual(["vu ", { mention: "Pipo" }, ", (", { mention: "agent" }, ") a@b"]);
    publishIdentities({ "/r": ids });
    server.use(
      http.get("/api/cards/c1/comments", () =>
        HttpResponse.json({ comments: [{ id: 1, ts: 1, by: "me@corp.io", as: "person", text: "salut @1000000+pipo-dev", mentions: [] }] }),
      ),
    );
    render(<CardComments thread="/api/cards/c1/comments" repoPath="/r" />);
    expect(await screen.findByText("@Pipo Dev")).toBeTruthy();
    expect(screen.queryByText(/281423231/)).toBeNull();
    publishIdentities({});
  });

  it("a shared repo: my lines say envoyé then partagé, the header the last sync; an unshared one says nothing", async () => {
    const now = Date.now();
    server.use(
      http.get("/api/cards/c1/comments", () =>
        HttpResponse.json({ comments: [c(1, "old"), c(2, "new"), c(3, "theirs", "agent")], sync: { syncedAt: now - 40_000, retrying: false, pending: [2] } }),
      ),
      http.get("/api/cards/c2/comments", () => HttpResponse.json({ comments: [c(1, "local")] })),
    );
    const { unmount } = render(<CardComments thread="/api/cards/c1/comments" repoPath={null} />);
    await screen.findByText("new");
    expect(screen.getByTestId("thread-sync").textContent).toMatch(/40 s/);
    const [old, fresh, theirs] = screen.getAllByRole("listitem");
    expect(old!.textContent).toMatch(/shared|partagé/);
    expect(fresh!.textContent).toMatch(/sent|envoyé/);
    expect(theirs!.textContent).not.toMatch(/shared|partagé|sent|envoyé/);
    unmount();
    render(<CardComments thread="/api/cards/c2/comments" repoPath={null} />);
    await screen.findByText("local");
    expect(screen.queryByTestId("thread-sync")).toBeNull();
    expect(screen.getByRole("listitem").textContent).not.toMatch(/shared|partagé|sent|envoyé/);
  });

  it("markdown: bold, list, code, with mentions and cards inside them but not inside code; HTML stays text; newlines kept", async () => {
    const text = [
      "première ligne",
      "seconde ligne",
      "",
      "## Titre",
      "- puce pour @agent",
      "- *italique* **voir Refonte du fil**",
      "",
      "`@agent /card/k1` <img src=x onerror=alert(1)>",
      "```",
      "![x](/api/cards/c1/deliverables/a.png) Refonte du fil",
      "```",
      "[la carte](/card/k1) [site](https://example.test/a)",
    ].join("\n");
    server.use(http.get("/api/cards/c1/comments", () => HttpResponse.json({ comments: [c(1, text)] })));
    const { container } = render(
      <MemoryRouter>
        <CardComments thread="/api/cards/c1/comments" repoPath="/r" cards={[{ id: "k1", title: "Refonte du fil" }]} />
      </MemoryRouter>,
    );
    const cited = await screen.findByRole("link", { name: "Refonte du fil" });
    expect(cited.closest("strong")).toBeTruthy();
    expect(screen.getByTitle("@agent").closest("li li")).toBeTruthy();
    expect(screen.getAllByTitle("@agent")).toHaveLength(1);
    expect(screen.getByText("italique").tagName).toBe("EM");
    expect(screen.getByText("Titre")).toBeTruthy();
    expect(screen.getByText("@agent /card/k1").tagName).toBe("CODE");
    expect(container.querySelector("pre")!.textContent).toBe("![x](/api/cards/c1/deliverables/a.png) Refonte du fil");
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(screen.getByText(/première ligne/).textContent).toContain("première ligne\nseconde ligne");
    const own = screen.getByRole("link", { name: "la carte" });
    expect(own.getAttribute("href")).toBe("/card/k1");
    expect(own.getAttribute("target")).toBeNull();
    expect(screen.getByRole("link", { name: "site" }).getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("citations: an unknown /card/ id still links, a short title does not", () => {
    expect(citations("cf /card/zz et le fil", [{ id: "a", title: "fil" }])).toEqual(["cf ", { id: "zz", label: "/card/zz" }, " et le fil"]);
  });

  it("the header's bubble opens the project's thread over the view", async () => {
    server.use(
      http.get("/api/project/comments", ({ request }) =>
        HttpResponse.json({ comments: new URL(request.url).searchParams.get("repo") === "/r" ? [c(1, "hello team")] : [] }),
      ),
      http.get("/api/cards", () => HttpResponse.json({ cards: [], counts: {} })),
    );
    render(
      <MemoryRouter>
        <ProjectThreadButton repo="/r" />
      </MemoryRouter>,
    );
    expect(screen.queryByText("hello team")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Project discussion" }));
    await screen.findByText("hello team");
  });

  // Security first: only the exact deliverable form may ever become an <img>.
  it.each([
    "http://evil.test/a.png",
    "https://evil.test/api/cards/c1/deliverables/a.png",
    "//evil.test/api/cards/c1/deliverables/a.png",
    "data:image/png;base64,AAAA",
    "javascript:alert(1)",
    "/api/uploads/a.png",
    "/api/cards/c1/deliverables/a.svg",
    "/api/cards/c1/deliverables/a.png?x=1",
    "/api/cards/c1/deliverables/sub/a.png",
    "/api/cards/c1/deliverables/../a.png",
    "/api/cards/../deliverables/a.png",
    "/api/cards/c1/deliverables/%2e%2e%2fa.png",
    "/api/cards/c1/deliverables/%2E%2E/a.png",
    "/api/cards/c1/deliverables/.a.png",
    "/api/cards/c1/deliverables/a\\..\\b.png",
    "/api/project/images/a.png",
    `/api/project/images/${H}.svg`,
    `/api/project/images/${H}.png?repo=/etc`,
    `/api/project/images/../${H}.png`,
    `https://evil.test/api/project/images/${H}.png`,
  ])("images: %s stays text", (url) => {
    const text = `![x](${url})`;
    expect(messageParts(text).every((p) => typeof p === "string")).toBe(true);
    expect(messageParts(text).join("")).toBe(text);
  });

  it("images: a deliverable is a part of its own, a card title in its caption included", () => {
    const cards = [{ id: "k1", title: "Refonte du fil" }];
    expect(messageParts("vu ![Refonte du fil](/api/cards/c1/deliverables/shot%201.webp) @agent Refonte du fil", cards)).toEqual([
      "vu ",
      { image: "/api/cards/c1/deliverables/shot%201.webp", alt: "Refonte du fil" },
      " ",
      { mention: "agent" },
      " ",
      { id: "k1", label: "Refonte du fil" },
    ]);
  });

  it("images: the newlines around one add no blank line", () => {
    const a = "/api/cards/c1/deliverables/a.png";
    expect(messageParts(`vu :\n![a](${a})\n![b](${a})\nok`)).toEqual(["vu :", { image: a, alt: "a" }, { image: a, alt: "b" }, "ok"]);
  });

  it("images: shown in the bubble with their caption, open full screen together, a missing one keeps its caption", async () => {
    const a = "/api/cards/c1/deliverables/a.png";
    const b = "/api/cards/c1/deliverables/b.jpg";
    server.use(http.get("/api/cards/c1/comments", () => HttpResponse.json({ comments: [c(1, `![avant](${a}) ![après](${b})`)] })));
    render(<CardComments thread="/api/cards/c1/comments" repoPath={null} />);
    const img = await screen.findByRole("img", { name: "après" });
    expect(img.getAttribute("src")).toBe(b);
    expect(screen.getByText("après")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "après" }));
    const { result } = renderHook(() => useLightbox());
    expect(result.current).toEqual({ images: [a, b], index: 1 });
    act(() => closeLightbox());
    fireEvent.error(img);
    expect(screen.queryByRole("img", { name: "après" })).toBeNull();
    expect(screen.getByText("après")).toBeTruthy();
  });
});
