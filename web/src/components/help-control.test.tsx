import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { HelpMenu, resetWelcomeCheck } from "@/components/help-control";
import { readFirstSteps } from "@/lib/first-steps";
import { startHelp } from "@/lib/board";

vi.mock("@/lib/first-steps", async (orig) => ({ ...(await orig<typeof import("@/lib/first-steps")>()), readFirstSteps: vi.fn(async () => null) }));

vi.mock("@/lib/board", async (orig) => ({ ...(await orig<typeof import("@/lib/board")>()), fetchHelp: async () => ({ paneId: null, running: false }), startHelp: vi.fn() }));

describe("HelpMenu", () => {
  it("offers « Aide » in the ⋯ and opens the sheet with its Start button, never starting by itself", async () => {
    render(<HelpMenu />);
    await userEvent.click(screen.getByRole("button", { name: /plus d'actions|more actions/i }));
    await userEvent.click(screen.getByRole("menuitem", { name: /aide|help/i }));
    expect(await screen.findByRole("button", { name: /poser une question|ask for help/i })).toBeTruthy();
  });

  describe("welcome", () => {
    const steps = { fresh: true, project: false, phone: true, orchestrator: false };
    beforeEach(() => {
      localStorage.clear();
      resetWelcomeCheck();
      vi.mocked(startHelp).mockClear();
      vi.mocked(readFirstSteps).mockResolvedValue(steps);
    });

    it("opens once on a fresh install, ticks the steps from the state, never starts the agent", async () => {
      render(<HelpMenu />);
      expect(await screen.findByText(/bienvenue|welcome/i)).toBeTruthy();
      const boxes = await screen.findAllByRole("checkbox"); // steps come from a 2nd async read, after the welcome text
      expect(boxes.map((b) => b.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
      expect(startHelp).not.toHaveBeenCalled();
    });

    it("does not come back once closed", async () => {
      const { unmount } = render(<HelpMenu />);
      await screen.findByText(/bienvenue|welcome/i);
      await userEvent.keyboard("{Escape}");
      expect(localStorage.getItem("herdwise:help-welcomed")).toBe("1");
      unmount();
      resetWelcomeCheck();
      render(<HelpMenu />);
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.queryByText(/bienvenue|welcome/i)).toBeNull();
    });

    it("stays shut on an install that already has a project", async () => {
      vi.mocked(readFirstSteps).mockResolvedValue({ ...steps, fresh: false });
      render(<HelpMenu />);
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.queryByText(/bienvenue|welcome/i)).toBeNull();
    });
  });
});
