import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setPreference } from "@/i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ShareSettings } from "./share-settings";
import { ApiError } from "@/lib/api";
import type { RepoShare } from "@/lib/board";
import { setStatus } from "@/lib/status";

const base: RepoShare = { share: null, remotes: ["origin"], remote: "origin", branch: false, wasShared: false, identity: "me@t", sync: null };
let answer: RepoShare = base;
const fetchRepoShare = vi.fn(async (_r: string, _remote?: string) => answer);
const setRepoShare = vi.fn(async (_p: string, _r: string | null, _m?: boolean, _a?: boolean, _h?: string) => ({ ok: true as const }));
const proposal = { owners: ["boss", "acme"], owner: "boss", name: "app-board", taken: false as boolean | null, unfinished: null as string | null };
const fetchBoardRepo = vi.fn(async (_r: string, asked?: { owner: string; name: string }) => ({ ...proposal, ...asked }));
const createBoardRepo = vi.fn(async (_r: string, _o: string, _n: string) => ({ remote: "board" }));
const connectBoardRepo = vi.fn(async (_r: string, _a: string) => ({ remote: "board" }));
const resendJournal = vi.fn(async (_p: string) => ({ ok: true as const, lines: 4 }));

vi.mock("@/lib/board", async (orig) => ({
  ...(await orig<typeof import("@/lib/board")>()),
  fetchRepoShare: (r: string, remote?: string) => fetchRepoShare(r, remote),
  setRepoShare: (p: string, r: string | null, m?: boolean, a?: boolean, h?: string) => setRepoShare(p, r, m, a, h),
  fetchMainBranch: async () => ({ main: "main", protect: false, choice: null, githubProtected: true, protectedBranches: [] }),
  resendJournal: (p: string) => resendJournal(p),
  fetchBoardRepo: (r: string, a?: { owner: string; name: string }) => fetchBoardRepo(r, a),
  createBoardRepo: (r: string, o: string, n: string) => createBoardRepo(r, o, n),
  connectBoardRepo: (r: string, a: string) => connectBoardRepo(r, a),
}));

vi.mock("@/lib/status", async (orig) => ({ ...(await orig<typeof import("@/lib/status")>()), setStatus: vi.fn() }));

const show = async (a: RepoShare) => {
  answer = a;
  render(<ShareSettings repo="/r/app" />);
  return screen.findByRole("switch");
};
const inTheCode = async () => {
  await click(screen.getByRole("radio", { name: /Le dépôt du code/ }));
  await click(screen.getByRole("button", { name: "Continuer" }));
};
const click = (el: HTMLElement) => act(async () => void fireEvent.click(el));

beforeEach(() => {
  fetchRepoShare.mockClear();
  setRepoShare.mockClear();
  for (const f of [fetchBoardRepo, createBoardRepo, connectBoardRepo]) f.mockClear();
  setPreference("fr");
});
afterEach(() => setPreference("en"));

describe("ShareSettings (ADR 0048 §1, §6)", () => {
  it("is off by default, signals an existing branch, and shares only after the confirm", async () => {
    const sw = await show({ ...base, branch: true });
    expect(sw).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("Ce dépôt a déjà un board partagé sur origin.")).toBeInTheDocument();
    await click(sw);
    expect(setRepoShare).not.toHaveBeenCalled();
    expect(screen.getByText("Une sauvegarde du board est prise d'abord.")).toBeInTheDocument();
    expect(screen.getByText(/reconstruit ici/)).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Confirmer" }));
    expect(setRepoShare).toHaveBeenCalledWith("/r/app", "origin", true, undefined, undefined);
  });

  it("says in plain words that the backup failed and nothing was shared", async () => {
    setRepoShare.mockRejectedValueOnce(new ApiError("The backup failed, nothing was shared: ENOSPC: disk full", 409, "backup"));
    const sw = await show(base);
    await click(sw);
    await click(screen.getByRole("button", { name: "Confirmer" }));
    expect(setStatus).toHaveBeenCalledWith("La sauvegarde a échoué, rien n'a été partagé : ENOSPC: disk full", "error", null);
    expect(sw).toHaveAttribute("aria-checked", "false");
  });

  it("warns of the loss before a re-activation", async () => {
    await click(await show({ ...base, wasShared: true }));
    expect(screen.getByText(/est perdu — la sauvegarde le garde/)).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Annuler" }));
    expect(setRepoShare).not.toHaveBeenCalled();
  });

  it("says how many changes will not go before stopping", async () => {
    const sw = await show({ ...base, share: "origin", sync: { unsent: 3, readOnly: null, offline: true, rewritten: false, error: null } });
    expect(sw).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Hors ligne · 3 changements non envoyés");
    await click(sw);
    expect(screen.getByText("3 changements ne partiront pas.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Confirmer" }));
    expect(setRepoShare).toHaveBeenCalledWith("/r/app", null, undefined, undefined, undefined);
  });

  it("shows read-only and up-to-date states", async () => {
    await show({ ...base, share: "origin", sync: { unsent: 0, readOnly: "protected branch", offline: false, rewritten: false, error: null } });
    expect(screen.getByRole("status")).toHaveTextContent("Lecture seule : protected branch");
  });

  it("tells an access withdrawn from a network failure", async () => {
    await show({ ...base, share: "origin", sync: { unsent: 1, readOnly: null, offline: false, gone: true, rewritten: false, error: "x" } });
    expect(screen.getByRole("status")).toHaveTextContent("Tu n'as plus accès, ou le dépôt a disparu");
    expect(screen.queryByText(/Hors ligne/)).toBeNull();
  });

  it("signals a rewritten remote and resends this pair's journal on the gesture", async () => {
    await show({ ...base, share: "origin", sync: { unsent: 2, readOnly: null, offline: false, rewritten: true, error: null } });
    expect(screen.getByRole("status")).toHaveTextContent("Historique réécrit sur le remote");
    await click(screen.getByRole("button", { name: "Renvoyer mon journal" }));
    expect(resendJournal).toHaveBeenCalledWith("/r/app");
  });

  it("says another machine must be updated, and a branch of that name that is no board (ADR 0080)", async () => {
    await show({ ...base, share: "origin", sync: { unsent: 1, readOnly: null, offline: false, rewritten: false, foreign: true, outdated: true, error: "x" } });
    expect(screen.getByText(/Une autre machine doit être mise à jour/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("branche herdwise-board qui n'est pas un board partagé");
  });

  it("says how many received lines are set aside, and nothing when there are none (ADR 0091)", async () => {
    await show({ ...base, share: "origin", sync: { unsent: 0, skipped: 3, readOnly: null, offline: false, rewritten: false, error: null } });
    expect(screen.getByText(/3 lignes reçues sont écartées/)).toBeInTheDocument();
    cleanup();
    await show({ ...base, share: "origin", sync: { unsent: 0, skipped: 0, readOnly: null, offline: false, rewritten: false, error: null } });
    expect(screen.queryByText(/écartée/)).toBeNull();
  });

  it("offers no resend while the board is not shared", async () => {
    await show(base);
    expect(screen.queryByRole("button", { name: "Renvoyer mon journal" })).toBeNull();
  });

  it("cannot be turned on without a remote", async () => {
    expect(await show({ ...base, remotes: [], remote: null })).toBeDisabled();
  });

  it("says what goes, and asks a second agreement for a public remote", async () => {
    await click(await show({ ...base, visibility: "public" }));
    await inTheCode();
    expect(screen.getByText(/rapports d'agents, commentaires.*e-mail/)).toBeInTheDocument();
    expect(screen.getByText(/Dépôt public/)).toBeInTheDocument();
    expect(screen.getByText(/un dépôt privé pour le board seul/)).toBeInTheDocument();
    const confirm = screen.getByRole("button", { name: "Confirmer" });
    expect(confirm).toBeDisabled();
    await click(screen.getByRole("checkbox", { name: /rendre tout cela public/ }));
    await click(confirm);
    expect(setRepoShare).toHaveBeenCalledWith("/r/app", "origin", true, true, undefined);
  });

  it("warns on a project already shared on a public repo, without stopping it", async () => {
    const sw = await show({ ...base, share: "origin", visibility: "public" });
    expect(sw).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/Dépôt public/)).toBeInTheDocument();
    expect(setRepoShare).not.toHaveBeenCalled();
  });

  it("says an unknown visibility as such", async () => {
    await show({ ...base, visibility: "unknown" });
    expect(screen.getByText(/Visibilité.*inconnue/)).toBeInTheDocument();
    expect(screen.queryByText(/Dépôt public/)).toBeNull();
  });

  it("asks what goes to another remote, with nothing ticked, and sends the choice (ADR 0092)", async () => {
    await click(await show({ ...base, wasShared: true, moves: true }));
    const confirm = screen.getByRole("button", { name: "Confirmer" });
    const now = screen.getByRole("radio", { name: /À partir de maintenant/ });
    const all = screen.getByRole("radio", { name: /Tout l'historique.*Ceci entre dans un historique git permanent/ });
    expect(now).not.toBeChecked();
    expect(all).not.toBeChecked();
    expect(confirm).toBeDisabled();
    await click(all);
    expect(screen.getByText(/est perdu — la sauvegarde le garde/)).toBeInTheDocument();
    await click(now);
    expect(screen.queryByText(/est perdu — la sauvegarde le garde/)).toBeNull();
    await click(confirm);
    expect(setRepoShare).toHaveBeenCalledWith("/r/app", "origin", true, undefined, "now");
  });

  it("still asks the agreement for a public remote once the choice is made, and says a board is already there", async () => {
    await click(await show({ ...base, moves: true, branch: true, visibility: "public" }));
    await inTheCode();
    expect(screen.getByText(/origin porte déjà un board/)).toBeInTheDocument();
    await click(screen.getByRole("radio", { name: /À partir de maintenant/ }));
    expect(screen.getByRole("button", { name: "Confirmer" })).toBeDisabled();
  });

  it("asks nothing when sharing again on the same remote", async () => {
    await click(await show({ ...base, wasShared: true, moves: false }));
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByRole("button", { name: "Confirmer" })).toBeEnabled();
  });

  it("offers the remote choice when there are several", async () => {
    await show({ ...base, remotes: ["origin", "private"] });
    expect(screen.getByRole("combobox", { name: "Remote" })).toBeInTheDocument();
  });
});

describe("a private repository for the board alone (ADR 0096)", () => {
  const toConfirm = async () => click(screen.getByRole("button", { name: "Continuer" }));
  /** Once connected, the bridge answers for the new remote. */
  const connected = () => (answer = { ...base, remotes: ["origin", "board"], remote: "board", visibility: "private" });

  it.each(["public", "unknown"] as const)("is the first choice when the code is %s, and is created only after a confirm that says what it is", async (visibility) => {
    await click(await show({ ...base, visibility }));
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(3);
    expect(radios[0]).toBe(screen.getByRole("radio", { name: /Un dépôt privé à part/ }));
    expect(radios[0]).toBeChecked();
    fireEvent.change(screen.getByRole("combobox", { name: "Compte ou organisation" }), { target: { value: "acme" } });
    await toConfirm();
    expect(createBoardRepo).not.toHaveBeenCalled();
    const said = screen.getByRole("alertdialog");
    for (const text of ["acme", "app-board", "Privé"]) expect(said).toHaveTextContent(text);
    connected();
    await click(screen.getByRole("button", { name: "Créer le dépôt privé" }));
    expect(createBoardRepo).toHaveBeenCalledWith("/r/app", "acme", "app-board");
    // The existing confirm, on the new remote: nothing is shared before it.
    expect(setRepoShare).not.toHaveBeenCalled();
    await click(screen.getByRole("button", { name: "Confirmer" }));
    expect(setRepoShare).toHaveBeenCalledWith("/r/app", "board", true, undefined, undefined);
  });

  it("is not asked when the code is private", async () => {
    await click(await show({ ...base, visibility: "private" }));
    expect(screen.queryByRole("radio")).toBeNull();
    expect(fetchBoardRepo).not.toHaveBeenCalled();
  });

  it("says a taken name, and goes no further", async () => {
    await click(await show({ ...base, visibility: "public" }));
    fetchBoardRepo.mockResolvedValueOnce({ ...proposal, taken: true });
    await toConfirm();
    expect(screen.getByRole("alert")).toHaveTextContent("Ce nom est déjà pris");
    expect(screen.queryByRole("button", { name: "Créer le dépôt privé" })).toBeNull();
  });

  it("says a repository that is not private, shares nothing, and continues that same one", async () => {
    await click(await show({ ...base, visibility: "public" }));
    await toConfirm();
    createBoardRepo.mockRejectedValueOnce(new ApiError("x", 409, "not-private"));
    fetchBoardRepo.mockResolvedValueOnce({ ...proposal, taken: true, unfinished: "boss/app-board" });
    await click(screen.getByRole("button", { name: "Créer le dépôt privé" }));
    expect(screen.getByRole("alert")).toHaveTextContent("n'est pas privé : rien n'a été envoyé");
    expect(setRepoShare).not.toHaveBeenCalled();
    expect(screen.getByText(/boss\/app-board a déjà été créé/)).toBeInTheDocument();
    connected();
    await toConfirm();
    expect(createBoardRepo).toHaveBeenLastCalledWith("/r/app", "boss", "app-board");
    expect(screen.getByRole("button", { name: "Confirmer" })).toBeEnabled();
  });

  it("takes the address of a repository that exists", async () => {
    await click(await show({ ...base, visibility: "public" }));
    await click(screen.getByRole("radio", { name: /qui existe déjà/ }));
    expect(screen.getByRole("button", { name: "Continuer" })).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Adresse du dépôt" }), { target: { value: " git@git.home:boss/b.git " } });
    // Its visibility may be unknown: the question is not asked again.
    answer = { ...base, remotes: ["origin", "board"], remote: "board", visibility: "unknown" };
    await toConfirm();
    expect(connectBoardRepo).toHaveBeenCalledWith("/r/app", "git@git.home:boss/b.git");
    expect(createBoardRepo).not.toHaveBeenCalled();
    await click(screen.getByRole("button", { name: "Confirmer" }));
    expect(setRepoShare).toHaveBeenCalledWith("/r/app", "board", true, undefined, undefined);
  });

  it("leaves the other ways open when GitHub cannot be asked", async () => {
    fetchBoardRepo.mockRejectedValueOnce(new ApiError("x", 409, "no-gh"));
    await click(await show({ ...base, visibility: "unknown" }));
    expect(screen.getByRole("alert")).toHaveTextContent("gh, n'est pas installé");
    expect(screen.getByRole("button", { name: "Continuer" })).toBeDisabled();
    await inTheCode();
    expect(screen.getByRole("button", { name: "Confirmer" })).toBeEnabled();
  });
});
