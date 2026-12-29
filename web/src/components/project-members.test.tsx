import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProjectMembers } from "./project-members";
import { ApiError } from "@/lib/api";
import type { Members, MemberGesture, MemberRemoval } from "@/lib/board";
import { setPreference } from "@/i18n";

const repos: Members["repos"] = [
  { ok: true, role: "code", name: "me/app", private: true, canManage: true, canReadOnly: false },
  { ok: true, role: "board", name: "me/app-board", private: true, canManage: true, canReadOnly: false },
];
const me = { login: "me", person: null, self: true, owner: true, access: { code: "admin", board: "admin" } };
const ana = { login: "ana", person: { email: "a@x", name: "Ana" }, self: false, owner: false, access: { code: "write", board: null } };
const base: Members = { shared: true, separate: true, me: "me", repos, members: [me, ana], invitations: [{ login: "bob", person: null, on: "code", expired: false }] };

let answer: Members = base;
const fetchMembers = vi.fn(async () => answer);
const inviteMember = vi.fn(async (_b: unknown): Promise<MemberGesture> => ({ state: "done", results: [], message: "MSG" }));
const cancelInvitation = vi.fn(async (..._a: unknown[]): Promise<MemberGesture> => ({ state: "done", results: [] }));
const removeMember = vi.fn(async (..._a: unknown[]): Promise<MemberGesture> => ({ state: "done", results: [{ role: "code", name: "me/app", ok: true, state: "removed" }] }));
const removal: MemberRemoval = {
  login: "ana",
  person: ana.person,
  repos: [{ ok: true, role: "code", name: "me/app", canManage: true, state: "member", privateForksDeleted: true, organization: false }],
  machines: { theirs: ["ana-laptop"], unknown: ["old-box"] },
  cards: [{ id: "c1", title: "Fix the bell", assigned: true, held: false }],
};
const checkRemoval = vi.fn(async () => removal);

vi.mock("@/lib/board", async (orig) => ({
  ...(await orig<typeof import("@/lib/board")>()),
  fetchMembers: () => fetchMembers(),
  inviteMember: (b: unknown) => inviteMember(b),
  cancelInvitation: (...a: unknown[]) => cancelInvitation(...a),
  removeMember: (...a: unknown[]) => removeMember(...a),
  checkRemoval: () => checkRemoval(),
  fetchInviteMessage: async () => "MSG",
}));

const click = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const show = async (a: Members = base) => {
  answer = a;
  await act(async () => void render(<MemoryRouter><ProjectMembers repo="/r/app" /></MemoryRouter>));
};
const type = (value: string) => fireEvent.change(screen.getByRole("textbox"), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  setPreference("fr");
});
afterEach(() => {
  cleanup();
  setPreference("en");
});

describe("ProjectMembers (ADR 0095)", () => {
  it("lists a person per line with their access, and the pending invitations", async () => {
    await show();
    expect(screen.getByText("Ana")).toBeInTheDocument();
    expect(screen.getByText("Code : écrit · Board : aucun accès")).toBeInTheDocument();
    expect(screen.getByText("@bob")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Annuler l'invitation" })).toBeInTheDocument();
  });

  it("sends nothing before the confirm, then gives the message to send", async () => {
    await show();
    await click("Inviter");
    expect(screen.getByText("Inviter sur le dépôt du code (me/app)")).toBeInTheDocument();
    expect(screen.getByText("Inviter sur le dépôt du board (me/app-board)")).toBeInTheDocument();
    expect(screen.getByText(/voient ce que les agents y publient/)).toBeInTheDocument();
    type("@zoe");
    expect(inviteMember).not.toHaveBeenCalled();
    await click("Envoyer l'invitation");
    expect(inviteMember).toHaveBeenCalledWith({ repo: "/r/app", login: "zoe", on: ["code", "board"], readOnly: false, lang: "fr" });
    expect(screen.getByText("MSG")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copier" })).toBeInTheDocument();
    expect(screen.getByText(/n'envoie pas de courriel/)).toBeInTheDocument();
  });

  it("says which repository failed on a partial invitation, and retries", async () => {
    inviteMember.mockResolvedValueOnce({
      state: "partial",
      message: "MSG",
      results: [
        { role: "code", name: "me/app", ok: true, state: "invited" },
        { role: "board", name: "me/app-board", ok: false, kind: "no-right", error: "x" },
      ],
    });
    await show();
    await click("Inviter");
    type("zoe");
    await click("Envoyer l'invitation");
    expect(screen.getByRole("heading", { name: "Invitation faite en partie" })).toBeInTheDocument();
    expect(screen.getByText(/me\/app-board\) : ton compte GitHub/)).toBeInTheDocument();
    await click("Réessayer");
    expect(inviteMember).toHaveBeenCalledTimes(2);
  });

  it("keeps the form and words the refusal when the invitation fails", async () => {
    inviteMember.mockRejectedValueOnce(new ApiError("no person has this login on GitHub", 404, "no-account"));
    await show();
    await click("Inviter");
    type("nobody");
    await click("Envoyer l'invitation");
    expect(screen.getByRole("alert")).toHaveTextContent("Aucune personne n'a cet identifiant sur GitHub.");
    expect(screen.getByRole("button", { name: "Retour aux membres" })).toBeInTheDocument();
  });

  it("lists what a removal cuts and what stays open, and removes only on confirm", async () => {
    await show();
    await click("Retirer @ana");
    expect(screen.getByText(/ana-laptop/)).toBeInTheDocument();
    expect(screen.getByText(/old-box/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Réglages → Pairs" })).toHaveAttribute("href", "/settings?tab=peers");
    expect(screen.getByText(/Fix the bell/)).toBeInTheDocument();
    expect(screen.getByText(/déjà téléchargé/)).toBeInTheDocument();
    expect(screen.getByText(/forks privés/)).toBeInTheDocument();
    expect(removeMember).not.toHaveBeenCalled();
    await click("Confirmer le retrait");
    expect(removeMember).toHaveBeenCalledWith("/r/app", "ana", ["code"]);
    expect(screen.getByRole("heading", { name: "Accès retiré" })).toBeInTheDocument();
  });

  it("cancels an invitation only after a second tap", async () => {
    await show();
    await click("Annuler l'invitation");
    expect(cancelInvitation).not.toHaveBeenCalled();
    await click("Confirmer l'annulation");
    expect(cancelInvitation).toHaveBeenCalledWith("/r/app", "bob", ["code"]);
  });

  it("has a screen for nobody else and for a project that is not shared", async () => {
    await show({ ...base, shared: false, separate: false, repos: [repos[0]!], members: [me], invitations: [] });
    expect(screen.getByText("Personne d'autre pour l'instant.")).toBeInTheDocument();
    expect(screen.getByText(/n'est pas partagé/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Inviter" })).toBeInTheDocument();
  });

  it("says how to connect gh, with a way out", async () => {
    await show({ ...base, members: [], invitations: [], repos: [{ ok: false, role: "code", name: "me/app", kind: "signed-out", error: "x" }] });
    expect(screen.getByText(/gh auth login/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Inviter" })).toBeNull();
    await click("Réessayer");
    expect(fetchMembers).toHaveBeenCalledTimes(2);
  });

  it("links to the project's page on another host", async () => {
    await show({ ...base, members: [], invitations: [], repos: [{ ok: false, role: "code", name: null, kind: "other-host", error: "x", page: "https://git.example.org/team/app" }] });
    expect(screen.getByRole("link", { name: "Ouvrir la page du projet" })).toHaveAttribute("href", "https://git.example.org/team/app");
  });

  it("offers no gesture without the right to manage, and says so", async () => {
    await show({ ...base, repos: [{ ...(repos[0] as Extract<Members["repos"][number], { ok: true }>), canManage: false }] });
    expect(screen.getByText(/administrateur/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Inviter" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Retirer/ })).toBeNull();
  });

  it("shows loading, then an error with a retry", async () => {
    fetchMembers.mockRejectedValueOnce(new ApiError("GitHub cannot be reached", 500, "offline"));
    await show();
    expect(screen.getByRole("alert")).toHaveTextContent("GitHub est injoignable");
    await click("Réessayer");
    expect(screen.getByText("Ana")).toBeInTheDocument();
  });
});
