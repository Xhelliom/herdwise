import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";

import { setPreference } from "@/i18n";
import { SLICE_BYTES } from "@/lib/backup";
import { server } from "@/test/setup";
import { BackupControl } from "./backup-control";

afterEach(() => setPreference("en"));

const size = () => server.use(http.get("/api/backup/size", () => HttpResponse.json({ bytes: 2_700_000_000, deliverables: 2_000_000_000 })));

describe("BackupControl", () => {
  it("says the deliverables are in, and the size to expect, before the download", async () => {
    size();
    render(<BackupControl device={undefined} />);
    expect(screen.getByText(/preferences and deliverables as one file/)).toBeInTheDocument();
    expect(await screen.findByText("About 2.7 GB, with 2 GB of deliverables included.")).toBeInTheDocument();
  });

  it("the same in French", async () => {
    size();
    setPreference("fr");
    render(<BackupControl device={undefined} />);
    expect((await screen.findByText(/livrables inclus/)).textContent).toMatch(/^Environ 2,7\sGo, dont 2\sGo de livrables inclus\.$/);
  });

  it("names the file it is downloading, or says why it could not", async () => {
    size();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    server.use(http.post("/api/backup/prepare", () => HttpResponse.json({ id: "a", filename: "b.json", bytes: 5_000_000, skipped: 1 })));
    render(<BackupControl device={undefined} />);
    await userEvent.click(screen.getByRole("button", { name: "Download backup" }));
    expect(await screen.findByText(/Download started: b\.json \(5 MB\)\. Files that changed meanwhile and were left out: 1\./)).toBeInTheDocument();
    server.use(http.post("/api/backup/prepare", () => HttpResponse.json({ ok: false, error: "backup failed: disk full" }, { status: 500 })));
    await userEvent.click(screen.getByRole("button", { name: "Download backup" }));
    expect(await screen.findByText("Couldn't back up: backup failed: disk full")).toBeInTheDocument();
    click.mockRestore();
  });

  it("shows how much of the file is sent while restoring", async () => {
    size();
    server.use(
      http.post("/api/backup/upload", async ({ request }) => {
        if (new URL(request.url).searchParams.get("id")) await delay(150);
        return HttpResponse.json({ id: "u" });
      }),
      http.post("/api/backup/restore", () => HttpResponse.json({ ok: true, tables: { card: 3 }, files: 2, safetyBackup: "/s", restartRequired: true })),
    );
    const { container } = render(<BackupControl device={undefined} />);
    await userEvent.upload(container.querySelector("input")!, new File([new Uint8Array(SLICE_BYTES * 2)], "b.json", { type: "application/json" }));
    await userEvent.click(screen.getByRole("button", { name: "Restore b.json" }));
    await userEvent.click(screen.getByRole("button", { name: "Tap again to replace" }));
    expect(await screen.findByText("Sending… 50%")).toBeInTheDocument();
    expect(await screen.findByText("Restored 3 rows, 2 files and 0 local preferences.")).toBeInTheDocument();
  });
});
