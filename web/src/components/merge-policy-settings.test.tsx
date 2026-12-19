import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";

import { server } from "@/test/setup";
import { setPreference } from "@/i18n";
import { MergePolicySettings } from "./merge-policy-settings";

// The project's « Fusion » block: the branches the board never merges into.
describe("MergePolicySettings", () => {
  it("lists the protected branches, adds one and removes one", async () => {
    setPreference("fr");
    let saved: unknown = null;
    server.use(
      http.get("/api/repos/merge-policy", () => HttpResponse.json({ protectedBranches: ["master"], workBranch: null })),
      http.post("/api/repos/merge-policy", async ({ request }) => {
        saved = await request.json();
        return HttpResponse.json({ protectedBranches: ["master"], workBranch: null, ...(saved as object) });
      }),
    );
    render(<MergePolicySettings repo="/repo" />);
    expect(await screen.findByRole("group", { name: "Fusion" })).toBeTruthy();
    expect(screen.getByText("master")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Branche à protéger"), { target: { value: " prod " } });
    fireEvent.click(screen.getByRole("button", { name: "Protéger" }));
    await waitFor(() => expect(saved).toEqual({ path: "/repo", protectedBranches: ["master", "prod"] }));
    expect(await screen.findByText("prod")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Ne plus protéger master" }));
    await waitFor(() => expect(saved).toEqual({ path: "/repo", protectedBranches: ["prod"] }));
  });

  it("sets the work branch, and empties it", async () => {
    setPreference("fr");
    let saved: unknown = null;
    server.use(
      http.get("/api/repos/merge-policy", () => HttpResponse.json({ protectedBranches: [], workBranch: null })),
      http.post("/api/repos/merge-policy", async ({ request }) => {
        saved = await request.json();
        return HttpResponse.json({ protectedBranches: [], ...(saved as object) });
      }),
    );
    render(<MergePolicySettings repo="/repo" />);
    const input = await screen.findByLabelText("Branche de travail");
    fireEvent.change(input, { target: { value: "develop" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(saved).toEqual({ path: "/repo", workBranch: "develop" }));
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(saved).toEqual({ path: "/repo", workBranch: null }));
  });

  it("switches to « after review », and says what it means for someone alone", async () => {
    setPreference("fr");
    let saved: unknown = null;
    server.use(
      http.get("/api/repos/merge-policy", () => HttpResponse.json({ protectedBranches: [], workBranch: null, mergeMode: "auto" })),
      http.post("/api/repos/merge-policy", async ({ request }) => {
        saved = await request.json();
        return HttpResponse.json({ protectedBranches: [], workBranch: null, ...(saved as object) });
      }),
    );
    render(<MergePolicySettings repo="/repo" />);
    expect(await screen.findByRole("radio", { name: "Automatique" })).toBeChecked();
    expect(screen.queryByText(/Seul sur ce projet/)).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Après relecture" }));
    await waitFor(() => expect(saved).toEqual({ path: "/repo", mergeMode: "review" }));
    expect(await screen.findByText(/Seul sur ce projet/)).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Après relecture" })).toBeChecked();
  });

  it("names the PRs GitHub still merges on green", async () => {
    setPreference("fr");
    server.use(
      http.get("/api/repos/merge-policy", () =>
        HttpResponse.json({ protectedBranches: [], workBranch: null, mergeMode: "review", stillArmed: [{ title: "Ma carte", url: "https://gh/pull/1" }] }),
      ),
    );
    render(<MergePolicySettings repo="/repo" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Auto-merge encore armé");
    expect(screen.getByRole("link", { name: "Ma carte" })).toHaveAttribute("href", "https://gh/pull/1");
  });

  it("says when nothing is protected", async () => {
    setPreference("fr");
    server.use(http.get("/api/repos/merge-policy", () => HttpResponse.json({ protectedBranches: [], workBranch: null })));
    render(<MergePolicySettings repo="/repo" />);
    expect(await screen.findByText(/Aucune autre branche protégée/)).toBeTruthy();
  });
});
