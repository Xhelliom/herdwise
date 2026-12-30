import { beforeEach, describe, expect, test } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";

import { server } from "@/test/setup";
import { MachineNameControl } from "@/components/machine-name-control";
import { setPreference } from "@/i18n";
import { clearPeerCache } from "@/lib/peers";

let posted: unknown[];

beforeEach(() => {
  setPreference("en");
  clearPeerCache();
  posted = [];
  server.use(
    http.get("/api/machine-name", () => HttpResponse.json({ shortName: "Atelier", icon: "corgi" })),
    http.post("/api/machine-name", async ({ request }) => {
      posted.push(await request.json());
      return HttpResponse.json({ ok: true });
    }),
  );
});

describe("MachineNameControl", () => {
  test("shows the saved name, warns about installed apps, and saves a new or empty one", async () => {
    render(<MachineNameControl />);
    const input = screen.getByRole("textbox", { name: /Short name of this machine/ });
    await waitFor(() => expect(input).toHaveValue("Atelier"));
    expect(input).toHaveAttribute("maxlength", "12");
    expect(screen.getByText(/reinstalled/)).toBeInTheDocument();

    await userEvent.clear(input);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(posted).toEqual([{ shortName: "", icon: "corgi" }]));
  });

  test("the five dogs: the saved one is selected, the keyboard picks another, the tab's icon follows", async () => {
    document.head.innerHTML = '<link rel="icon" href="/favicon.svg"><link rel="apple-touch-icon" href="/apple-touch-icon.png">';
    render(<MachineNameControl />);
    await waitFor(() => expect(screen.getByRole("radio", { name: "Corgi" })).toBeChecked());
    expect(screen.getAllByRole("radio")).toHaveLength(5);
    const hrefs = () => [...document.head.querySelectorAll("link")].map((l) => l.getAttribute("href"));
    expect(hrefs()).toEqual(["/icons/corgi/favicon.svg", "/icons/corgi/apple-touch-icon.png"]);

    screen.getByRole("radio", { name: "Corgi" }).focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(screen.getByRole("radio", { name: "Kelpie" })).toBeChecked();
    expect(posted).toEqual([]); // nothing leaves before Save
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(posted).toEqual([{ shortName: "Atelier", icon: "kelpie" }]));
    await waitFor(() => expect(hrefs()).toEqual(["/favicon.svg", "/apple-touch-icon.png"]));
  });
});
