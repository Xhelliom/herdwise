import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import { setPreference } from "@/i18n";

import { SettingsRoute } from "./settings";

function mount(url: string) {
  const router = createMemoryRouter([{ path: "/settings", element: <SettingsRoute /> }, { path: "*", element: null }], {
    initialEntries: ["/", url],
    initialIndex: 1,
  });
  render(<RouterProvider router={router} />);
  return router;
}

const selected = () => screen.getByRole("tab", { selected: true }).textContent;

beforeEach(() => {
  setPreference("en");
  localStorage.clear();
});

describe("SettingsRoute tabs", () => {
  it("opens the tab named in the address", () => {
    mount("/settings?tab=agents");
    expect(selected()).toBe("Agents");
  });

  it("falls back to the first tab on an unknown one", () => {
    mount("/settings?tab=nope");
    expect(selected()).toBe("Display");
  });

  it("writes the tab to the address in place, keeping the session", async () => {
    const router = mount("/settings?session=s1");
    await userEvent.click(screen.getByRole("tab", { name: "Agents" }));
    expect(router.state.location.search).toBe("?session=s1&tab=agents");
    expect(router.state.historyAction).toBe("REPLACE");
  });

  it("puts dictation under Voice, between Agents and Peers, and no longer under System", async () => {
    mount("/settings?tab=voice");
    const names = screen.getAllByRole("tab").map((x) => x.textContent);
    expect(names.slice(names.indexOf("Agents"), names.indexOf("Agents") + 3)).toEqual(["Agents", "Voice", "Peers"]);
    expect(await screen.findByText("Dictation")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "System" }));
    expect(screen.queryByText("Dictation")).toBeNull();
  });
});
