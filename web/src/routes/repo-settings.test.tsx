import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import { setPreference } from "@/i18n";
import { autonomyPath } from "@/lib/board";
import { server } from "@/test/setup";

import { RepoSettingsRoute } from "./repo-settings";

function mount(url: string, ...extra: Parameters<typeof server.use>) {
  server.use(
    http.get("*/api/orchestrator/autonomy", () => HttpResponse.json({ autonomy: { enabled: false, maxChain: 1, stopOnRed: true, maxRounds: 5 } })),
    http.get("*/api/repos", () => HttpResponse.json({ repos: [{ path: "/r/new", gate: "make test" }] })),
  );
  server.use(...extra);
  const router = createMemoryRouter([{ path: "/board/settings", element: <RepoSettingsRoute /> }, { path: "/board/prs", element: <p>prs</p> }], {
    initialEntries: [url],
  });
  render(<RouterProvider router={router} />);
}

beforeEach(() => {
  setPreference("en");
  localStorage.clear();
});

describe("RepoSettingsRoute", () => {
  it("shows the repo's settings even when it has no card", async () => {
    mount("/board/settings?repo=%2Fr%2Fnew");
    expect(await screen.findByRole("region", { name: "Autonomy" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /make test/ })).toBeInTheDocument();
  });

  it("saves a number when its field is left, autonomy off, within 1 to 15", async () => {
    const sent: unknown[] = [];
    server.use(
      http.put("*/api/orchestrator/autonomy", async ({ request }) => {
        const body = (await request.json()) as { maxRounds: number };
        sent.push(body);
        return HttpResponse.json({ autonomy: { enabled: false, maxChain: 1, stopOnRed: true, maxRounds: body.maxRounds } });
      }),
    );
    mount("/board/settings?repo=%2Fr%2Fnew");
    const input = await screen.findByLabelText("Rounds before calling me");
    expect(input).toHaveValue(5);
    expect(input).toBeEnabled();
    await userEvent.clear(input);
    await userEvent.type(input, "16");
    await userEvent.tab();
    expect(input).toHaveValue(5); // out of range: back to the saved value
    await userEvent.clear(input);
    await userEvent.type(input, "12");
    expect(sent).toEqual([]); // nothing per keystroke
    await userEvent.tab();
    await screen.findByDisplayValue("12");
    expect(sent).toEqual([{ repoPath: "/r/new", maxRounds: 12 }]);
  });

  it("sets the four values in one tap, and says Custom for a mix that is no level", async () => {
    const sent: unknown[] = [];
    let autonomy = { enabled: true, startWhenIdle: false, maxChain: 2 as number | null, maxLots: 1, stopOnRed: true, maxRounds: 5 };
    mount(
      "/board/settings?repo=%2Fr%2Fnew",
      http.get("*/api/orchestrator/autonomy", () => HttpResponse.json({ autonomy })),
      http.put("*/api/orchestrator/autonomy", async ({ request }) => {
        const body = (await request.json()) as Partial<typeof autonomy>;
        sent.push(body);
        autonomy = { ...autonomy, ...body };
        return HttpResponse.json({ autonomy });
      }),
    );
    expect(await screen.findByText(/^Custom:/)).toBeInTheDocument();
    expect(screen.getByLabelText("Lots at once")).not.toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "All out" }));
    expect(await screen.findByRole("button", { name: "All out", pressed: true })).toBeInTheDocument();
    expect(screen.queryByText(/^Custom:/)).not.toBeInTheDocument();
    expect(sent).toEqual([{ repoPath: "/r/new", enabled: true, startWhenIdle: true, maxChain: null, maxLots: 5 }]);
    await userEvent.click(screen.getByText("Fine settings"));
    expect(screen.getByLabelText("Lots at once")).toHaveValue(5);
  });

  it.each([
    [1, [{ repoPath: "/r/new", maxLots: 5 }], 5],
    [6, [], 6],
  ])("pressing All out already in force, at %i lots at once, raises it to 5 and never lowers it", async (maxLots, writes, after) => {
    const sent: unknown[] = [];
    let autonomy = { enabled: true, startWhenIdle: true, maxChain: null, maxLots, stopOnRed: true, maxRounds: 5 };
    mount(
      "/board/settings?repo=%2Fr%2Fnew",
      http.get("*/api/orchestrator/autonomy", () => HttpResponse.json({ autonomy })),
      http.put("*/api/orchestrator/autonomy", async ({ request }) => {
        const body = (await request.json()) as Partial<typeof autonomy>;
        sent.push(body);
        autonomy = { ...autonomy, ...body };
        return HttpResponse.json({ autonomy });
      }),
    );
    await userEvent.click(await screen.findByRole("button", { name: "All out", pressed: true }));
    await userEvent.click(screen.getByText("Fine settings"));
    const lots = screen.getByLabelText("Lots at once");
    await waitFor(() => expect(lots).toHaveValue(after));
    expect(sent).toEqual(writes);
    // A lower number typed afterwards is kept, and the level keeps its name.
    await userEvent.clear(lots);
    await userEvent.type(lots, "2");
    await userEvent.tab();
    await screen.findByDisplayValue("2");
    expect(sent).toEqual([...writes, { repoPath: "/r/new", maxLots: 2 }]);
    expect(screen.getByRole("button", { name: "All out" })).toHaveAttribute("aria-pressed", "true");
  });

  it("switches automatic phase chiefs without touching the level, and says Manual leaves it without effect", async () => {
    const sent: unknown[] = [];
    let autonomy = { enabled: true, startWhenIdle: false, maxChain: 1, maxLots: 1, stopOnRed: true, maxRounds: 5, phaseChiefs: false };
    mount(
      "/board/settings?repo=%2Fr%2Fnew",
      http.get("*/api/orchestrator/autonomy", () => HttpResponse.json({ autonomy })),
      http.put("*/api/orchestrator/autonomy", async ({ request }) => {
        const body = (await request.json()) as Partial<typeof autonomy>;
        sent.push(body);
        autonomy = { ...autonomy, ...body };
        return HttpResponse.json({ autonomy });
      }),
    );
    const sw = await screen.findByRole("switch", { name: "Automatic phase chiefs" });
    expect(sw).not.toBeChecked();
    expect(screen.getByText(/No effect on Manual/)).toBeInTheDocument();
    await userEvent.click(sw);
    await waitFor(() => expect(sw).toBeChecked());
    expect(sent).toEqual([{ repoPath: "/r/new", phaseChiefs: true }]);
    expect(screen.getByRole("button", { name: "Careful" })).toHaveAttribute("aria-pressed", "true");
  });

  it("says an active objective replaces the level", async () => {
    mount("/board/settings?repo=%2Fr%2Fnew", http.get("*/api/goals", () => HttpResponse.json({ goals: [{ status: "active" }] })));
    expect(await screen.findByText(/it replaces the level/)).toBeInTheDocument();
  });

  it("asks to pick a repo when none is chosen", () => {
    mount("/board/settings");
    expect(screen.getByText(/Pick a repo/)).toBeInTheDocument();
  });

  it("is a tab next to Open PRs, and the autonomy link lands on it", async () => {
    mount("/board/settings?repo=%2Fr%2Fnew");
    const nav = screen.getByRole("navigation", { name: "Board views" });
    expect(within(nav).getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Open PRs" })).toHaveAttribute("href", "/board/prs?repo=%2Fr%2Fnew");
    expect(autonomyPath("/r/new")).toBe("/board/settings?repo=%2Fr%2Fnew#project-autonomy");
    await userEvent.click(within(nav).getByRole("link", { name: "Open PRs" }));
    expect(await screen.findByText("prs")).toBeInTheDocument();
  });

  const everything = () => [
    http.get("*/api/repos/integration", () => HttpResponse.json({ integration: "pr" })),
    http.get("*/api/repos/plan-export", () => HttpResponse.json({ enabled: true })),
    http.get("*/api/repos/merge-policy", () => HttpResponse.json({ protectedBranches: ["main"], workBranch: null })),
    http.get("*/api/repos/model", () =>
      HttpResponse.json({
        harnesses: [
          { kind: "claude", provider: false, providers: [], value: { provider: null, model: "sonnet", effort: null } },
          { kind: "orchestrator", provider: false, providers: [], value: null },
        ],
      }),
    ),
    http.get("*/api/repos/kept-mcp", () => HttpResponse.json({ kept: ["ctx"], available: { mcp: ["ctx", "other"], plugins: [] } })),
    http.get("*/api/flows", () => HttpResponse.json({ flows: [] })),
    http.get("*/api/repos/share", () => HttpResponse.json({ share: null, remotes: ["origin"], remote: "origin", branch: false, wasShared: false, identity: null, sync: null })),
    http.get("*/api/peers", () => HttpResponse.json({ name: "me", invitation: null, inbound: [], outbound: [], environments: [], error: null })),
  ];

  it("ranges every setting under four titled sections, in order", async () => {
    mount("/board/settings?repo=%2Fr%2Fnew", ...everything());
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Autonomy",
      "Review and merge",
      "Project agents",
      "Team and machines",
    ]);
    for (const name of ["Autonomy level"]) expect(await screen.findByRole("group", { name })).toBeInTheDocument();
    expect(screen.getByText("Fine settings")).toBeInTheDocument();
    for (const label of ["Rounds before calling me", "Work branch", "Branch to protect", "Default flow"])
      expect(await screen.findByLabelText(label)).toBeInTheDocument();
    for (const name of [/merge.*PR/i, /plan/i, /share this/i])
      expect(await screen.findByRole("switch", { name })).toBeInTheDocument();
    expect(await screen.findByRole("group", { name: "claude" })).toBeInTheDocument();
    expect(await screen.findByRole("group", { name: "orchestrator" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "other" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /make test/ })).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: /another machine|other machine/i })).toBeInTheDocument();
  });

  it("folds models, kept tools and gate on a phone, each showing its value", async () => {
    mount("/board/settings?repo=%2Fr%2Fnew", ...everything());
    const models = (await screen.findByText("claude sonnet · orchestrator —")).closest("details")!;
    expect(models).not.toHaveAttribute("open");
    const tools = (await screen.findByText("1 of 2")).closest("details")!;
    expect(tools).not.toHaveAttribute("open");
    expect(await screen.findByRole("button", { name: /Gate.*make test/ })).toBeInTheDocument();
  });

  describe("the plan export of a board kept out of the code's repository", () => {
    const planRoutes = (sent: unknown[], apart: boolean, enabled: boolean, kind = "public") => [
      http.get("*/api/repos/plan-export", () => HttpResponse.json({ enabled, apart })),
      http.post("*/api/repos/plan-export", async ({ request }) => {
        const body = (await request.json()) as { enabled: boolean; acceptPublic?: boolean };
        sent.push(body);
        if (apart && body.enabled && !body.acceptPublic) return HttpResponse.json({ ok: false, error: "x", kind }, { status: 409 });
        return HttpResponse.json({ ok: true, enabled: body.enabled });
      }),
    ];

    it.each(["public", "unknown"])("says why it is off, offers the plan, and asks before turning it on (%s)", async (kind) => {
      const sent: unknown[] = [];
      mount("/board/settings?repo=%2Fr%2Fnew", ...planRoutes(sent, true, false, kind));
      const toggle = await screen.findByRole("switch", { name: /export the plan/i });
      expect(toggle).not.toBeChecked();
      expect(await screen.findByText(/shared on another repository than the code's/)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Download the roadmap" })).toHaveAttribute("href", "/api/roadmap?repo=%2Fr%2Fnew&format=md");
      await userEvent.click(toggle);
      const ask = await screen.findByRole("alertdialog", { name: /export the plan/i });
      expect(ask).toHaveTextContent(kind === "public" ? "is public" : "unknown");
      expect(toggle).not.toBeChecked();
      await userEvent.click(within(ask).getByRole("button", { name: "Turn on" }));
      await waitFor(() => expect(toggle).toBeChecked());
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(sent).toEqual([{ path: "/r/new", enabled: true }, { path: "/r/new", enabled: true, acceptPublic: true }]);
    });

    it("says nothing more on any other board", async () => {
      mount("/board/settings?repo=%2Fr%2Fnew", ...planRoutes([], false, true));
      expect(await screen.findByRole("switch", { name: /export the plan/i })).toBeChecked();
      expect(screen.queryByText(/shared on another repository than the code's/)).toBeNull();
    });
  });
});
