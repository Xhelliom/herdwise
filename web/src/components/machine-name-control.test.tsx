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
    http.get("/api/machine-name", () => HttpResponse.json({ shortName: "Atelier" })),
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
    await waitFor(() => expect(posted).toEqual([{ shortName: "" }]));
  });
});
