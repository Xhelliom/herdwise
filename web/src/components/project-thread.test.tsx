import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router";

import { server } from "@/test/setup";
import { ImageLightboxHost } from "./image-lightbox";
import { ProjectThreadButton } from "./project-thread";

describe("the project's thread sheet", () => {
  it("an image opens full screen over it, usable, and closing it (button or Escape) keeps the sheet", async () => {
    server.use(
      http.get("/api/project/comments", () =>
        HttpResponse.json({ comments: [{ id: 1, ts: 1, by: null, as: "orchestrator", text: "![un](/api/cards/c1/deliverables/a.png)", mentions: [] }] }),
      ),
      http.get("/api/cards", () => HttpResponse.json({ cards: [], counts: {} })),
    );
    render(
      <MemoryRouter>
        <ProjectThreadButton repo="/r" />
        <ImageLightboxHost />
      </MemoryRouter>,
    );
    const viewer = () => document.querySelector("dialog");
    const sheet = () => screen.queryByRole("img", { name: "un", hidden: true });
    await userEvent.click(screen.getByRole("button", { name: "Project discussion" }));
    const image = await screen.findByRole("button", { name: "un" });

    await userEvent.click(image);
    // The sheet's scroll lock cancels wheel/touchmove outside it: the viewer's swipe must get through.
    expect(fireEvent.wheel(viewer()!.querySelector(".snap-x")!, { deltaX: 100 })).toBe(true);
    // userEvent refuses to click under `pointer-events: none`, which the sheet puts on <body>.
    await userEvent.click(viewer()!.querySelector('button[aria-label="Close"]')!);
    expect(viewer()).toBeNull();
    expect(sheet()).toBeTruthy();

    await userEvent.click(image);
    await userEvent.keyboard("{Escape}");
    expect(viewer()).toBeNull();
    expect(sheet()).toBeTruthy();

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(sheet()).toBeNull());
  });
});
