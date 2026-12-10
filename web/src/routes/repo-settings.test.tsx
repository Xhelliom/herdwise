import { render, screen, within } from "@testing-library/react";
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
    expect(sent).toEqual([{ repoPath: "/r/new", enabled: true, startWhenIdle: true, maxChain: null, maxLots: 3 }]);
    await userEvent.click(screen.getByText("Fine settings"));
    expect(screen.getByLabelText("Lots at once")).toHaveValue(3);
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
});
