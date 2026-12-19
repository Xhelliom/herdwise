import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setPreference } from "@/i18n";
import type { MainBranch } from "@/lib/board";

import { MainBranchProtection } from "./main-branch-protection";

let answer: MainBranch;
const setMainBranch = vi.fn(async (_r: string, protect: boolean) => ({ ...answer, protect, protectedBranches: [] }));
vi.mock("@/lib/board", async (orig) => ({
  ...(await orig<typeof import("@/lib/board")>()),
  fetchMainBranch: async () => answer,
  setMainBranch: (r: string, p: boolean) => setMainBranch(r, p),
}));

beforeEach(() => {
  answer = { main: "trunk", protect: true, choice: true, githubProtected: false, protectedBranches: [] };
  setPreference("fr");
});
afterEach(() => setPreference("en"));

describe("MainBranchProtection (ADR 0083)", () => {
  it("names the branch, says both states, and unticks in one tap", async () => {
    render(<MainBranchProtection repo="/r" onSaved={() => {}} />);
    const box = await screen.findByRole("checkbox", { name: "Protéger la branche principale (trunk)" });
    expect(box).toBeChecked();
    expect(screen.getByText("Les PR vers trunk attendent qu'une personne les fusionne.")).toBeInTheDocument();
    expect(screen.getByText(/GitHub ne protège pas trunk/)).toBeInTheDocument();
    await act(async () => void fireEvent.click(box));
    expect(setMainBranch).toHaveBeenCalledWith("/r", false);
    expect(screen.getByText("Le board fusionne seul quand la CI est verte.")).toBeInTheDocument();
  });

  it("says an unreadable name and guesses nothing, without the GitHub warning", async () => {
    answer = { ...answer, main: null, githubProtected: null };
    render(<MainBranchProtection repo="/r" onSaved={() => {}} />);
    expect(await screen.findByRole("checkbox", { name: "Protéger la branche principale (nom illisible)" })).toBeChecked();
    expect(screen.queryByText(/ne protège pas/)).not.toBeInTheDocument();
  });
});
