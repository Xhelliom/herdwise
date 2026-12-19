import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import { ReviewRequest, ReviewsAsked } from "./review-request";
import { setPreference } from "@/i18n";
import { server } from "@/test/setup";

beforeEach(() => setPreference("en"));

const serve = (over: object = {}) =>
  server.use(http.get("/api/board/review-request", () => HttpResponse.json({ review: true, members: [{ email: "bob@x.io", name: "Bob", github: false }], pending: [], ...over })));
const mount = (element: React.ReactElement) => render(<RouterProvider router={createMemoryRouter([{ path: "/", element }])} />);

describe("ReviewRequest", () => {
  it("asks any other member by default, or the one picked", async () => {
    const bodies: unknown[] = [];
    serve();
    server.use(
      http.post("/api/board/review-request", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ ok: true, github: "none" });
      }),
    );
    mount(<ReviewRequest repo="/repo" cardId="c1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Ask" }));
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Reviewer" }), "Bob");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() => expect(bodies).toEqual([{ repo: "/repo", cards: ["c1"], to: null }, { repo: "/repo", cards: ["c1"], to: "bob@x.io" }]));
  });

  it("lists what is asked of this pair, linked to the PR", async () => {
    serve({ pending: [{ cardId: "c1", title: "Ship it", url: "https://github.com/o/r/pull/7", to: null, by: "Ana", forMe: true }] });
    mount(<ReviewsAsked repo="/repo" />);
    expect(await screen.findByRole("link", { name: /Ship it.*Ana asks for your review/ })).toHaveAttribute("href", "/board/prs/7?repo=%2Frepo");
  });
});
