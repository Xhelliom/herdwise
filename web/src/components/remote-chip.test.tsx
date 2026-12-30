import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";

import type { CardView } from "@/lib/board";
import { CardRow } from "./project-row";
import { CardTile } from "./card-tile";

// « on <machine> » on the project row and on the cards tile: only while the card still has to run there.
const card = (over: Partial<CardView> = {}) =>
  ({
    id: "c1",
    title: "ship it",
    status: "ready",
    statusSince: 0,
    updatedAt: 0,
    createdAt: 0,
    acceptance: [],
    runtime: null,
    repoPath: null,
    environment: { peer: "atelier", name: "web" },
    ...over,
  }) as CardView;

const views = {
  row: (c: CardView) => (
    <MemoryRouter>
      <ul>
        <CardRow card={c} note="1st of the lot" />
      </ul>
    </MemoryRouter>
  ),
  tile: (c: CardView) => <CardTile card={c} onClick={() => {}} />,
};

describe.each(Object.entries(views))("remote chip on the %s", (_, view) => {
  it("names the machine, truncated, with the environment as tooltip", () => {
    render(view(card()));
    const name = screen.getByText("atelier");
    expect(name).toHaveClass("truncate");
    expect(name.parentElement).toHaveAttribute("title", "web");
    expect(screen.getByText("on atelier")).toHaveClass("sr-only");
  });

  it.each([{ environment: null }, { environment: undefined }, { status: "done" }, { status: "archived" }] as Partial<CardView>[])(
    "says nothing for %o",
    (over) => {
      render(view(card(over)));
      expect(screen.queryByText("atelier")).toBeNull();
    },
  );
});
