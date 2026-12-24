import { act, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { publishCardRepos } from "@/lib/card-repos";
import { PAGE_TABS_EVENT } from "@/lib/docs";
import { __setListedRepos } from "@/lib/listed-repos";
import { ThreadRoute } from "@/routes/thread";
import { server } from "@/test/setup";

import { BoardTabs, RepoTitle, boardTabFor, visibleTabs } from "./board-tabs";
import { fold } from "./repo-picker";

const openPicker = async () => {
  await userEvent.click(screen.getByRole("button", { name: /^Repository,/ }));
  return screen.findByRole("combobox", { name: "Search a project" });
};
const choose = async (name: string) => {
  await openPicker();
  await userEvent.click(screen.getByRole("option", { name }));
};

const withCards = (...paths: string[]) =>
  server.use(http.get("/api/cards", () => HttpResponse.json({ cards: paths.map((repoPath, i) => ({ repoPath, updatedAt: -i })), counts: {} })));

describe("BoardTabs and RepoTitle", () => {
  beforeEach(() => publishCardRepos([])); // module-wide: one test's repos are not the next one's

  it("knows which view it is on", () => {
    expect(boardTabFor("/board")).toBe("board");
    expect(boardTabFor("/board/project")).toBe("project");
    expect(boardTabFor("/board/prs")).toBe("prs");
    expect(boardTabFor("/board/recette")).toBe("recette");
    expect(boardTabFor("/board/settings")).toBe("settings");
    expect(boardTabFor("/card/x")).toBeNull();
  });

  it("marks the current view and carries the repo to the others", () => {
    render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <BoardTabs /> }], { initialEntries: ["/board/project?repo=%2Fr%2Fapp"] })} />);
    expect(screen.getByRole("link", { name: "Project" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Cards" })).toHaveAttribute("href", "/board?repo=%2Fr%2Fapp");
    expect(screen.getByRole("link", { name: "Open PRs" })).toHaveAttribute("href", "/board/prs?repo=%2Fr%2Fapp");
  });

  it("shows every tab in priority order, each labelled, and no « More » when they all fit", () => {
    render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <BoardTabs /> }], { initialEntries: ["/board/project"] })} />);
    const nav = screen.getByRole("navigation");
    expect([...nav.querySelectorAll("a")].map((a) => a.textContent)).toEqual(["Project", "Cards", "Discussion", "Testing", "Roadmap", "Open PRs", "Documents", "Settings"]);
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
  });

  it("puts what does not fit behind « More », the current tab always shown", () => {
    const w = [80, 80, 80, 80, 80, 80, 80];
    expect(visibleTabs(w, 600, 60, 0)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    // 300 px: three tabs and « More ».
    expect(visibleTabs(w, 300, 60, 0)).toEqual([0, 1, 2]);
    // The current one, past the shown, takes the last place.
    expect(visibleTabs(w, 300, 60, 5)).toEqual([0, 1, 5]);
    expect(visibleTabs(w, 300, 60, 1)).toEqual([0, 1, 2]);
    expect(visibleTabs(w, 300, 60, -1)).toEqual([0, 1, 2]);
  });

  it("switches the repo from any of the views, keeping the view and not stacking history", async () => {
    withCards("/r/app", "/r/web");
    const router = createMemoryRouter(
      [{ path: "*", element: <RepoTitle /> }],
      { initialEntries: ["/board/project?repo=%2Fr%2Fapp"] },
    );
    render(<RouterProvider router={router} />);
    expect(screen.getByRole("button", { name: "Repository, app" })).toBeInTheDocument();
    await openPicker();
    await userEvent.click(await screen.findByRole("option", { name: "web" }));
    expect(router.state.location.pathname).toBe("/board/project");
    expect(router.state.location.search).toBe("?repo=%2Fr%2Fweb");
    expect(router.state.historyAction).toBe("REPLACE");
    await choose("All projects");
    expect(router.state.location.search).toBe("");
  });

  it("offers the repos with cards and the ones listed by hand — not every repo the bridge knows", async () => {
    withCards("/r/app");
    __setListedRepos(["/r/pinson"]);
    const router = createMemoryRouter([{ path: "*", element: <RepoTitle /> }], {
      initialEntries: ["/board/project"],
    });
    render(<RouterProvider router={router} />);
    await openPicker();
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["All projects", "app", "pinson", "Add a project…"]);
    await userEvent.click(screen.getByRole("option", { name: "pinson" }));
    expect(router.state.location.search).toBe("?repo=%2Fr%2Fpinson");
  });

  it("on the project page, reads no second list once the page's own named the repos", async () => {
    let reads = 0;
    server.use(http.get("/api/cards", () => (reads++, HttpResponse.json({ cards: [], counts: {} }))));
    publishCardRepos([{ path: "/r/app", name: "app" }]);
    const at = (url: string) => render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <RepoTitle /> }], { initialEntries: [url] })} />);
    at("/board/project?repo=%2Fr%2Fapp").unmount();
    at("/board/thread?repo=%2Fr%2Fapp");
    await waitFor(() => expect(reads).toBe(1)); // the discussion's, which loads no card
  });

  it("adds a known repo to the list and opens its project", async () => {
    withCards("/r/app");
    __setListedRepos(["/r/pinson"]);
    let posted: unknown;
    server.use(
      http.get("/api/repos", () =>
        HttpResponse.json({
          repos: [
            { path: "/r/app", name: "app", source: "card" },
            { path: "/r/pinson", name: "pinson", source: "herd", listed: true },
            { path: "/r/scan", name: "scan", source: "scan" },
          ],
          hiddenCount: 0,
        }),
      ),
      http.post("/api/repos/listed", async ({ request }) => {
        posted = await request.json();
        return HttpResponse.json({ ok: true, paths: ["/r/pinson", "/r/scan"] });
      }),
    );
    const router = createMemoryRouter([{ path: "*", element: <RepoTitle /> }], {
      initialEntries: ["/board"],
    });
    render(<RouterProvider router={router} />);
    await choose("Add a project…");
    await userEvent.click(await screen.findByRole("button", { name: /\/r\/scan/ }));
    expect(screen.queryByRole("button", { name: /\/r\/pinson/ })).toBeNull();
    expect(posted).toEqual({ path: "/r/scan", listed: true });
    expect(router.state.location.pathname).toBe("/board/project");
    expect(router.state.location.search).toBe("?repo=%2Fr%2Fscan");
  });

  it("removes a hand-listed repo from the list", async () => {
    withCards("/r/app");
    __setListedRepos(["/r/pinson"]);
    let posted: unknown;
    server.use(
      http.post("/api/repos/listed", async ({ request }) => {
        posted = await request.json();
        return HttpResponse.json({ ok: true, paths: [] });
      }),
    );
    render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <RepoTitle /> }], { initialEntries: ["/board/project?repo=%2Fr%2Fpinson"] })} />);
    await choose("Remove from the list");
    expect(posted).toEqual({ path: "/r/pinson", listed: false });
    await waitFor(() => expect(screen.queryByRole("option", { name: "Remove from the list" })).toBeNull());
  });

  it("filters as you type, ignoring case and accents, and picks with the arrows and Enter", async () => {
    withCards("/r/Écran", "/r/eclair", "/r/web");
    expect(fold("Écran Été")).toBe("ecran ete");
    const router = createMemoryRouter(
      [{ path: "*", element: <RepoTitle /> }],
      { initialEntries: ["/board/prs"] },
    );
    render(<RouterProvider router={router} />);
    const input = await openPicker();
    expect(input).toHaveFocus();
    await userEvent.type(input, "ECR");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Écran", "Add a project…"]);
    await userEvent.clear(input);
    await userEvent.type(input, "écl");
    expect(input).toHaveAttribute("aria-activedescendant", screen.getByRole("option", { name: "eclair" }).id);
    await userEvent.keyboard("{ArrowDown}{ArrowUp}");
    expect(screen.getByRole("option", { name: "eclair" })).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Enter}");
    expect(router.state.location.pathname).toBe("/board/prs");
    expect(router.state.location.search).toBe("?repo=%2Fr%2Feclair");
  });

  it("closes on Escape without changing project", async () => {
    withCards("/r/app");
    const router = createMemoryRouter([{ path: "*", element: <RepoTitle /> }], { initialEntries: ["/board?repo=%2Fr%2Fapp"] });
    render(<RouterProvider router={router} />);
    await openPicker();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
    expect(router.state.location.search).toBe("?repo=%2Fr%2Fapp");
  });

  it("lists every project on a view that only knows its own repo", async () => {
    __setListedRepos(["/r/pinson"]);
    withCards("/r/app", "/r/web");
    render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <ThreadRoute /> }], { initialEntries: ["/board/thread?repo=%2Fr%2Fapp"] })} />);
    await openPicker();
    await waitFor(() => expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["All projects", "app", "web", "pinson", "Add a project…"]));
  });
});

// jsdom has no widths and no ResizeObserver: without both, nothing is ever measured and these prove nothing.
describe("BoardTabs, when the measured row gets shorter", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** Every tab (and « More ») 80 px wide, in a row of `room` px; /r/app has one page tab until `untick`. */
  function setup(room: number) {
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(80);
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(room);
    let ticked = ["plan.html"];
    server.use(http.get("/api/docs/page-tabs", ({ request }) => HttpResponse.json({ tabs: new URL(request.url).searchParams.get("repo") === "/r/app" ? ticked : [], showcase: null })));
    const router = createMemoryRouter([{ path: "*", element: <BoardTabs /> }], { initialEntries: ["/board/settings?repo=%2Fr%2Fapp"] });
    render(<RouterProvider router={router} />);
    const untick = () => {
      ticked = [];
      act(() => void window.dispatchEvent(new Event(PAGE_TABS_EVENT)));
    };
    return { router, untick };
  }
  const links = () => [...screen.getByRole("navigation").querySelectorAll("a")].map((a) => a.textContent);

  it("survives a change to a project without page tabs", async () => {
    const { router } = setup(2000);
    await screen.findByRole("link", { name: "plan" });
    await act(() => router.navigate("/board/settings?repo=%2Fr%2Fweb"));
    expect(screen.queryByRole("link", { name: "plan" })).toBeNull();
    expect(links()).toHaveLength(8);
  });

  it("survives unticking a shown page tab, the current tab shown and the hidden ones under « More »", async () => {
    // Five places of 80 px: « More » and four tabs, the current « Settings » among them.
    const { untick } = setup(400);
    await userEvent.click(await screen.findByRole("button", { name: "More" }));
    await screen.findByRole("menuitem", { name: "plan" });
    untick();
    await waitFor(() => expect(screen.queryByRole("menuitem", { name: "plan" })).toBeNull());
    expect(links().slice(0, 4)).toEqual(["Project", "Cards", "Discussion", "Settings"]);
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Testing", "Roadmap", "Open PRs", "Documents"]);
  });

  it("survives unticking a page tab that was in the row", async () => {
    const { untick } = setup(2000);
    await screen.findByRole("link", { name: "plan" });
    untick();
    await waitFor(() => expect(screen.queryByRole("link", { name: "plan" })).toBeNull());
    expect(links()).toHaveLength(8);
  });
});
