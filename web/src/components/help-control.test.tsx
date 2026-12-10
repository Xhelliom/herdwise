import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { HelpMenu, resetWelcomeCheck } from "@/components/help-control";
import { readFirstSteps } from "@/lib/first-steps";
import { startHelp } from "@/lib/board";
import { ApiError } from "@/lib/api";
import { FirstStepsCard } from "@/components/home-dashboard";

vi.mock("@/lib/first-steps", async (orig) => ({ ...(await orig<typeof import("@/lib/first-steps")>()), readFirstSteps: vi.fn(async () => null) }));

vi.mock("@/lib/board", async (orig) => ({ ...(await orig<typeof import("@/lib/board")>()), fetchHelp: async () => ({ paneId: null, running: false }), startHelp: vi.fn() }));

describe("HelpMenu", () => {
  it("offers « Aide » in the ⋯ and opens the sheet with its Start button, never starting by itself", async () => {
    render(<HelpMenu />);
    await userEvent.click(screen.getByRole("button", { name: /plus d'actions|more actions/i }));
    await userEvent.click(screen.getByRole("menuitem", { name: /aide|help/i }));
    expect(await screen.findByRole("button", { name: /poser une question|ask for help/i })).toBeTruthy();
  });

  it("says why the agent cannot start without Claude Code", async () => {
    vi.mocked(startHelp).mockRejectedValue(new ApiError("x", 409, "claude-missing"));
    render(<HelpMenu />);
    await userEvent.click(screen.getByRole("button", { name: /plus d'actions|more actions/i }));
    await userEvent.click(screen.getByRole("menuitem", { name: /aide|help/i }));
    await userEvent.click(await screen.findByRole("button", { name: /poser une question|ask for help/i }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Claude Code/);
  });

  it("the home card reopens the sheet and can be hidden", async () => {
    localStorage.clear();
    vi.mocked(readFirstSteps).mockResolvedValue({ fresh: true, project: false, phone: false, orchestrator: false, repo: null });
    const { unmount } = render(<FirstStepsCard />);
    await userEvent.click(await screen.findByRole("button", { name: /voir les étapes|see the steps/i }));
    expect(await screen.findByRole("button", { name: /ajouter un projet|add a project/i })).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(await screen.findByRole("button", { name: /masquer|hide/i }));
    expect(screen.queryByRole("button", { name: /voir les étapes|see the steps/i })).toBeNull();
    unmount();
    render(<FirstStepsCard />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("button", { name: /voir les étapes|see the steps/i })).toBeNull();
  });

  describe("welcome", () => {
    const steps = { fresh: true, project: false, phone: true, orchestrator: false, repo: null };
    beforeEach(() => {
      localStorage.clear();
      resetWelcomeCheck();
      vi.mocked(startHelp).mockClear();
      vi.mocked(readFirstSteps).mockResolvedValue(steps);
    });

    it("opens once on a fresh install, each step an action with its button, never starts the agent", async () => {
      render(<HelpMenu />);
      expect(await screen.findByText(/bienvenue|welcome/i)).toBeTruthy();
      expect(await screen.findByRole("button", { name: /ajouter un projet|add a project/i })).toBeTruthy();
      expect(screen.getByRole("button", { name: /^(démarrer|start)$/i })).toHaveProperty("disabled", true);
      expect(screen.queryByRole("button", { name: /^(activer|enable)$/i })).toBeNull(); // done: a tick, no button
      expect(screen.queryByRole("checkbox")).toBeNull();
      expect(startHelp).not.toHaveBeenCalled();
    });

    it("does not come back once closed", async () => {
      const { unmount } = render(<HelpMenu />);
      await screen.findByText(/bienvenue|welcome/i);
      await userEvent.keyboard("{Escape}");
      expect(localStorage.getItem("herdwise:help-welcomed")).toBe("1");
      expect(await screen.findByText(/« ⋯ »/)).toBeTruthy();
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
