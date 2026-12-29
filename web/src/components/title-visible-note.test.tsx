import { render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, expect, it } from "vitest";

import { setPreference } from "@/i18n";
import { server } from "@/test/setup";
import { NewCardSheet } from "./new-card-sheet";

beforeEach(() => setPreference("en"));

// The pre-selected repo is the one asked about: the reminder needs no tap.
it.each([true, false])("a new card says its title will be visible only when the board is kept apart (%s)", async (apart) => {
  let asked = false;
  server.use(
    http.get("*/api/repos", () => HttpResponse.json({ repos: [{ path: "/r/app", name: "app", hidden: false }], hiddenCount: 0 })),
    http.get("*/api/repos/plan-export", () => ((asked = true), HttpResponse.json({ enabled: !apart, apart }))),
  );
  render(<NewCardSheet open onClose={() => {}} onCreate={() => {}} tags={[]} />);
  if (apart) expect(await screen.findByText("This title will be visible in the repository.")).toBeInTheDocument();
  else {
    await expect.poll(() => asked).toBe(true);
    expect(screen.queryByText("This title will be visible in the repository.")).toBeNull();
  }
});
