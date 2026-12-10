import { render, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import { setPreference } from "@/i18n";
import { SettingsRoute } from "@/routes/settings";
import { server } from "@/test/setup";

beforeEach(() => {
  setPreference("en");
  localStorage.clear();
  server.use(
    http.get("*/api/flows", () => HttpResponse.json({ flows: [] })),
    http.get("*/api/repos", () =>
      HttpResponse.json({
        repos: [
          { path: "/r/gated", gate: "bun run check" },
          { path: "/r/flowed", flowId: "f1" },
          { path: "/r/bare" },
        ],
      }),
    ),
  );
});

describe("Settings → Agents", () => {
  it("names its four sections and folds away the repos with nothing set", async () => {
    render(
      <RouterProvider router={createMemoryRouter([{ path: "/settings", element: <SettingsRoute /> }], { initialEntries: ["/settings?tab=agents"] })} />,
    );
    const fold = (await screen.findByText("All repositories (1)")).closest("details")!;
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Limits", "Automations", "Libraries", "Per repo"]);
    expect(fold.open).toBe(false);
    expect(within(fold).getByText("bare")).toBeInTheDocument();
    expect(within(fold).queryByText("gated")).toBeNull();
    expect(within(fold).queryByText("flowed")).toBeNull();
    expect(screen.getByText("gated")).toBeInTheDocument();
    expect(screen.getByText("flowed")).toBeInTheDocument();
    // One row per repo: gate and flow together.
    expect(screen.getAllByText("gated")).toHaveLength(1);
    expect(screen.getByRole("combobox", { name: "Default flow — gated" })).toBeInTheDocument();
  });
});
