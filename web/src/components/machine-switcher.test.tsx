import { beforeEach, describe, expect, test } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";

import { server } from "@/test/setup";
import { MachineSwitcher } from "@/components/machine-switcher";
import { setPreference } from "@/i18n";
import { clearPeerCache, type PeersView } from "@/lib/peers";

let view: PeersView;
let tested: string[];
let shortName: string;

beforeEach(() => {
  setPreference("en");
  clearPeerCache();
  tested = [];
  shortName = "";
  view = {
    name: "arch-2",
    invitation: null,
    inbound: [],
    outbound: [
      { name: "win-cad", url: "https://win-cad.ts.net", pairedAt: "2026-10-26T10:00:00.000Z" },
      { name: "nas", url: "https://nas.ts.net", pairedAt: "2026-10-26T10:00:00.000Z" },
    ],
    environments: [],
    error: null,
  };
  server.use(
    http.get("/api/peers", () => HttpResponse.json(view)),
    http.get("/api/machine-name", () => HttpResponse.json({ shortName })),
    http.post("/api/peers/test", async ({ request }) => {
      const { name } = (await request.json()) as { name: string };
      tested.push(name);
      return HttpResponse.json({
        ok: true,
        test: name === "win-cad" ? { state: "ok", node: name, version: null, panes: 1, environments: [], seenAs: null } : { state: "unreachable", error: "timeout" },
      });
    }),
  );
});

describe("MachineSwitcher", () => {
  test("renders nothing without a paired peer", async () => {
    view = { ...view, outbound: [] };
    const { container } = render(<MachineSwitcher />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(tested).toEqual([]);
  });

  test("tests reachability on opening only, and links each peer to its own Collie", async () => {
    render(<MachineSwitcher />);
    const button = await screen.findByRole("button", { name: /machine: arch-2/i });
    expect(tested).toEqual([]); // nothing runs before the menu opens

    await userEvent.click(button);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("this machine")).toBeInTheDocument();
    const cad = within(dialog).getByRole("link", { name: /win-cad/ });
    expect(cad).toHaveAttribute("href", "https://win-cad.ts.net");
    expect(cad).toHaveAttribute("target", "_blank");
    await waitFor(() => expect(cad).toHaveTextContent(/reachable/));
    await waitFor(() => expect(within(dialog).getByRole("link", { name: /nas/ })).toHaveTextContent(/unreachable/));
    expect(tested.sort()).toEqual(["nas", "win-cad"]);
  });

  test("a reopen within the cache window does not test again", async () => {
    render(<MachineSwitcher />);
    await userEvent.click(await screen.findByRole("button", { name: /machine: arch-2/i }));
    await waitFor(() => expect(tested).toHaveLength(2));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: /machine: arch-2/i }));
    await screen.findByRole("dialog");
    expect(tested).toHaveLength(2);
  });

  test("speaks French", async () => {
    setPreference("fr");
    render(<MachineSwitcher />);
    await userEvent.click(await screen.findByRole("button", { name: /machine : arch-2/i }));
    expect(await screen.findByText("cette machine")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("link", { name: /win-cad/ })).toHaveTextContent(/joignable/));
  });

  test("a driven machine shows its short name on a phone, and lists only itself", async () => {
    shortName = "Atelier";
    view = { ...view, outbound: [], inbound: [{ name: "laptop", login: null, pairedAt: null, launch: null }] };
    render(<MachineSwitcher onPhone={false} />);
    const button = await screen.findByRole("button", { name: /machine: atelier/i });
    expect(within(button).getByText("Atelier")).not.toHaveClass("hidden");
    expect(button).not.toHaveClass("max-sm:hidden");
    await userEvent.click(button);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("this machine")).toBeInTheDocument();
    expect(within(dialog).queryAllByRole("link")).toEqual([]);
  });

  test("without a short name: icon on a phone, full name on a wide screen", async () => {
    render(<MachineSwitcher />);
    const button = await screen.findByRole("button", { name: /machine: arch-2/i });
    expect(within(button).getByText("arch-2")).toHaveClass("hidden", "sm:inline");
  });

  test("without a short name, a screen that keeps it off the phone still does", async () => {
    render(<MachineSwitcher onPhone={false} />);
    expect(await screen.findByRole("button", { name: /machine: arch-2/i })).toHaveClass("max-sm:hidden");
  });

  test("renders nothing for a short name alone, with no linked machine", async () => {
    shortName = "Atelier";
    view = { ...view, outbound: [] };
    const { container } = render(<MachineSwitcher />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
