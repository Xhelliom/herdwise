import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router";

import { setPreference } from "@/i18n";
import { server } from "@/test/setup";
import { PromoteButton } from "./promote-button";

beforeEach(() => setPreference("fr"));

const targets = (list: string[]) => http.get("/api/repos/promote", () => HttpResponse.json({ workBranch: "dev", targets: list }));
const mount = () => render(<PromoteButton repo="/repo" />, { wrapper: MemoryRouter });
const NAME = { name: "Préparer la mise en prod" };

describe("PromoteButton", () => {
  it("shows nothing without a target", async () => {
    let asked = false;
    server.use(http.get("/api/repos/promote", () => ((asked = true), HttpResponse.json({ workBranch: null, targets: [] }))));
    mount();
    await waitFor(() => expect(asked).toBe(true));
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("opens the PR and links to its sheet", async () => {
    let sent: unknown;
    server.use(
      targets(["main"]),
      http.post("/api/repos/promote", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ok: true, state: "opened", number: 7, url: "https://github.com/o/r/pull/7" });
      }),
    );
    mount();
    fireEvent.click(await screen.findByRole("button", NAME));
    expect(await screen.findByRole("link", { name: /PR n° 7/ })).toHaveAttribute("href", "/board/prs/7?repo=%2Frepo");
    expect(sent).toEqual({ path: "/repo", target: "main" });
  });

  it("says there is nothing to send", async () => {
    server.use(targets(["main"]), http.post("/api/repos/promote", () => HttpResponse.json({ ok: true, state: "nothing" })));
    mount();
    fireEvent.click(await screen.findByRole("button", NAME));
    expect(await screen.findByText(/Rien à mettre en prod/)).toBeTruthy();
  });

  it("asks which branch when several are protected", async () => {
    let sent: unknown;
    server.use(
      targets(["main", "prod"]),
      http.post("/api/repos/promote", async ({ request }) => ((sent = await request.json()), HttpResponse.json({ ok: true, state: "nothing" }))),
    );
    mount();
    fireEvent.click(await screen.findByRole("button", NAME));
    expect(sent).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "prod" }));
    await waitFor(() => expect(sent).toEqual({ path: "/repo", target: "prod" }));
  });
});
