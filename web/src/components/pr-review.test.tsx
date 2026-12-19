import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import { PrReview } from "./pr-review";
import { setPreference } from "@/i18n";
import { server } from "@/test/setup";

beforeEach(() => setPreference("en"));

const mount = (own?: boolean) => render(<RouterProvider router={createMemoryRouter([{ path: "/", element: <PrReview repo="/repo" number={7} own={own} /> }])} />);

describe("PrReview", () => {
  it("approves, and sends a change request with its text", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post("/api/board/prs/7/review", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ ok: true, delivery: "sent" });
      }),
    );
    mount();
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    await userEvent.click(screen.getByRole("button", { name: "Request changes" }));
    expect(screen.getByRole("button", { name: "Send the request" })).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox"), "Rename it");
    await userEvent.click(screen.getByRole("button", { name: "Send the request" }));
    await waitFor(() => expect(bodies).toEqual([{ repo: "/repo", action: "approve" }, { repo: "/repo", action: "request_changes", text: "Rename it" }]));
  });

  it("on the operator's own PR, says why instead of offering the buttons", () => {
    mount(true);
    expect(screen.getByText(/does not let its author/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
