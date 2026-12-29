import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setPreference } from "@/i18n";
import { setStatus } from "@/lib/status";
import { runTick } from "@/lib/tick";
import { server } from "@/test/setup";

import { AddProjectSheet } from "./add-project-sheet";

vi.mock("@/lib/status", async (orig) => ({ ...(await orig<typeof import("@/lib/status")>()), setStatus: vi.fn() }));

const yes = { state: "yes" };
const preview = (over: Record<string, unknown> = {}) => ({
  ok: true,
  code: { address: "git@github.com:acme/tides.git", access: yes, visibility: "private" },
  board: { address: "git@github.com:acme/tides.git", separate: false, access: yes, found: true, visibility: "private" },
  clone: null,
  folder: { path: "/home/u/git/tides", known: true },
  identity: { name: "Sam", email: "sam@example.com" },
  ...over,
});
const job = (states: string[], over: Record<string, unknown> = {}) => ({
  state: states.includes("failed") ? "failed" : states.every((s) => s === "done") ? "done" : "running",
  code: "git@github.com:acme/tides.git",
  board: "git@github.com:acme/tides.git",
  path: "/home/u/git/tides",
  request: { invitation: "Herdwise-Join: code=git@github.com:acme/tides.git", path: "/home/u/git/tides", share: true },
  steps: ["clone", "project", "backup", "board"].map((id, i) => ({ id, state: states[i] })),
  ...over,
});

let current: unknown;
let posts: { url: string; body: Record<string, unknown> }[];
let checked: unknown;

function serve() {
  server.use(
    http.get("*/api/repos", () => HttpResponse.json({ repos: [], hiddenCount: 0 })),
    http.post("*/api/repos/listed", () => HttpResponse.json({ paths: ["/home/u/git/tides"] })),
    http.get("*/api/projects/join", () => HttpResponse.json({ ok: true, job: current })),
    http.post("*/api/projects/join/check", async ({ request }) => {
      posts.push({ url: "check", body: (await request.json()) as Record<string, unknown> });
      return HttpResponse.json(checked as object);
    }),
    http.post("*/api/projects/join", async ({ request }) => {
      posts.push({ url: "join", body: (await request.json()) as Record<string, unknown> });
      current = job(["running", "pending", "pending", "pending"]);
      return HttpResponse.json({ ok: true, job: current }, { status: 202 });
    }),
  );
}

function open() {
  const router = createMemoryRouter([
    { path: "/", element: <AddProjectSheet open onClose={() => {}} exclude={[]} /> },
    { path: "/board/project", element: <p>project page</p> },
  ]);
  render(<RouterProvider router={router} />);
  return router;
}
const click = async (name: string | RegExp) => {
  const el = await screen.findByRole("button", { name });
  await act(async () => void fireEvent.click(el));
};
async function verify() {
  await click("Rejoindre un projet");
  fireEvent.change(screen.getByRole("textbox", { name: "Colle l'invitation ou l'adresse du dépôt" }), { target: { value: "git@github.com:acme/tides.git" } });
  await click("Vérifier");
}
const tick = () => act(() => runTick(() => {}, () => false));

beforeEach(() => {
  setPreference("fr");
  localStorage.removeItem("herdwise:join-seen");
  current = null;
  checked = preview();
  posts = [];
  vi.mocked(setStatus).mockClear();
  serve();
});
afterEach(() => setPreference("en"));

describe("Rejoindre un projet", () => {
  it("shows everything before anything is accepted, then follows the steps and opens the project", async () => {
    const router = open();
    await verify();
    expect(await screen.findByText("Les autres membres verront tes cartes et tes messages sur ce projet.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Dossier du code" })).toHaveValue("/home/u/git/tides");
    expect(screen.getByText(/Sam <sam@example.com>/)).toBeInTheDocument();
    expect(screen.getByText("Accès au code : oui")).toBeInTheDocument();
    expect(screen.getByText("Accès au board : oui")).toBeInTheDocument();
    expect(posts.map((p) => p.url)).toEqual(["check"]);

    await click("Accepter");
    expect(posts[1]!.body).toMatchObject({ path: "/home/u/git/tides", share: true });
    expect(await screen.findByText("Récupérer le code")).toBeInTheDocument();

    current = job(["done", "done", "done", "done"]);
    await tick();
    await screen.findByText("project page");
    expect(router.state.location.search).toBe("?repo=%2Fhome%2Fu%2Fgit%2Ftides");
    expect(setStatus).toHaveBeenCalledWith("Tu as rejoint tides", "success", 4000);
  });

  it("without access to the code, says what to ask and offers no accept", async () => {
    checked = preview({ code: { address: "git@github.com:acme/tides.git", access: { state: "no", kind: "refused", reason: "x" }, visibility: "unknown" } });
    open();
    await verify();
    expect(await screen.findByText("Accès au code : non")).toBeInTheDocument();
    expect(screen.getByText(/peux-tu me donner accès au dépôt git@github.com:acme\/tides.git/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copier le message" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Accepter|sans partage/ })).not.toBeInTheDocument();
  });

  it("with no shared board, offers to add the project without sharing", async () => {
    checked = preview({ board: { address: "git@github.com:acme/tides.git", separate: false, access: yes, found: false, visibility: "private" } });
    open();
    await verify();
    expect(await screen.findByText(/Aucun board partagé à cette adresse/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accepter" })).not.toBeInTheDocument();
    await click("Ajouter sans partage");
    expect(posts[1]!.body).toMatchObject({ share: false });
  });

  it("says a network failure and offers to check again", async () => {
    checked = preview({
      code: { address: "git@github.com:acme/tides.git", access: { state: "unknown", kind: "offline", reason: "x" }, visibility: "unknown" },
    });
    open();
    await verify();
    expect(await screen.findByText(/Le serveur ne répond pas/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accepter" })).not.toBeInTheDocument();
    await click("Vérifier à nouveau");
    expect(posts.map((p) => p.url)).toEqual(["check", "check"]);
  });

  it("says a taken folder, and takes an outside folder only once confirmed", async () => {
    let kind = "folder-taken";
    server.use(
      http.post("*/api/projects/join", async ({ request }) => {
        posts.push({ url: "join", body: (await request.json()) as Record<string, unknown> });
        return HttpResponse.json({ ok: false, kind, error: "x" }, { status: 409 });
      }),
    );
    open();
    await verify();
    await click("Accepter");
    expect(await screen.findByRole("alert")).toHaveTextContent("Ce dossier contient déjà quelque chose");
    kind = "folder-unconfirmed";
    fireEvent.change(screen.getByRole("textbox", { name: "Dossier du code" }), { target: { value: "/srv/tides" } });
    await click("Accepter");
    await click("Utiliser ce dossier");
    expect(posts.at(-1)!.body).toMatchObject({ path: "/srv/tides", confirmFolder: true });
  });

  it("shows where a running job stands when the sheet is opened again, and retries a failed step", async () => {
    current = job(["done", "done", "failed", "pending"], {
      steps: [
        { id: "clone", state: "done" },
        { id: "project", state: "done" },
        { id: "backup", state: "failed", kind: "offline", reason: "x" },
        { id: "board", state: "pending" },
      ],
    });
    open();
    expect(await screen.findByText(/Le serveur ne répond pas/)).toBeInTheDocument();
    expect(screen.getAllByText("faite")).toHaveLength(2);
    await click("Réessayer");
    expect(posts).toEqual([{ url: "join", body: (current as { request: unknown }).request }]);
  });

  it("leaves a failed join for the add screen, for good, and the join stays reachable", async () => {
    current = job(["failed", "pending", "pending", "pending"]);
    const listed: unknown[] = [];
    server.use(
      http.post("*/api/repos/listed", async ({ request }) => {
        listed.push(await request.json());
        return HttpResponse.json({ paths: ["/srv/other"] });
      }),
    );
    const first = render(<RouterProvider router={createMemoryRouter([{ path: "/", element: <AddProjectSheet open onClose={() => {}} exclude={[]} /> }])} />);
    await click("Retour à « Ajouter un projet »");
    first.unmount();

    open();
    const field = await screen.findByRole("textbox", { name: "Chercher un dépôt, ou saisir un chemin absolu" });
    await tick(); // the failed job has been answered again: it must not take the sheet over
    await click("Rejoindre un projet");
    expect(screen.getByRole("button", { name: "Réessayer" })).toBeInTheDocument();
    await click("Rejoindre un autre projet");
    await click("Retour à « Ajouter un projet »");
    expect(field).not.toBeInTheDocument(); // a fresh add screen
    fireEvent.change(screen.getByRole("textbox", { name: "Chercher un dépôt, ou saisir un chemin absolu" }), { target: { value: "/srv/other" } });
    await click("Ajouter /srv/other");
    expect(listed).toEqual([{ path: "/srv/other", listed: true }]);
  });

  it("does not jump back to a join already finished and seen", async () => {
    current = job(["done", "done", "done", "done"]);
    localStorage.setItem("herdwise:join-seen", "/home/u/git/tides");
    open();
    await waitFor(() => expect(screen.getByRole("button", { name: "Rejoindre un projet" })).toBeInTheDocument());
    expect(screen.queryByText("Récupérer le code")).not.toBeInTheDocument();
  });
});
