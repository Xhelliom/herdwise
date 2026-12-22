import { http, HttpResponse } from "msw";

import { applyClientPrefs, collectClientPrefs, downloadBackup, restoreBackup, SLICE_BYTES } from "./backup";
import { server } from "@/test/setup";

// The client half of the backup: which localStorage keys ride along, what comes back out of a
// restored file, and that the file itself travels as a link one way and in slices the other.

describe("backup", () => {
  beforeEach(() => localStorage.clear());

  it("collects every collie: preference and nothing else", () => {
    localStorage.setItem("collie:theme", "dark");
    localStorage.setItem("collie:display-prefs:v3", '{"wrap":true}');
    localStorage.setItem("some-other-app", "keep out");

    expect(collectClientPrefs()).toEqual({
      "collie:theme": "dark",
      "collie:display-prefs:v3": '{"wrap":true}',
    });
  });

  it("restores collie: prefs and ignores keys the file has no business setting", () => {
    // The document sat on a filesystem in between, so its keys are input like any other. Parsed
    // rather than written as a literal, so `__proto__` is a real own key here, as it would be.
    const written = applyClientPrefs(
      JSON.parse('{"collie:theme":"light","some-other-app":"not yours","__proto__":"nope"}'),
    );

    expect(written).toBe(1);
    expect(localStorage.getItem("collie:theme")).toBe("light");
    expect(localStorage.getItem("some-other-app")).toBeNull();
  });

  it("round-trips this browser's prefs through collect → apply", () => {
    localStorage.setItem("collie:theme", "dark");
    const saved = collectClientPrefs();
    localStorage.clear();

    expect(applyClientPrefs(saved)).toBe(1);
    expect(localStorage.getItem("collie:theme")).toBe("dark");
  });

  it("survives a document with no client half", () => {
    expect(applyClientPrefs(undefined)).toBe(0);
  });

  it("downloads through a link to the file the bridge prepared, with this browser's prefs in it", async () => {
    localStorage.setItem("collie:theme", "dark");
    let sent: unknown;
    server.use(
      http.post("/api/backup/prepare", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ id: "abc", filename: "herdwise-backup-2026-12-22.json", bytes: 9, skipped: 0 });
      }),
    );
    const clicked: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(`${this.getAttribute("href")} ${this.download}`);
    });
    await downloadBackup();
    click.mockRestore();
    expect(sent).toEqual({ client: { "collie:theme": "dark" } });
    expect(clicked).toEqual(["/api/backup?id=abc herdwise-backup-2026-12-22.json"]);
  });

  it("sends a restore in ordered slices, reports the progress and takes the prefs back", async () => {
    const offsets: string[] = [];
    server.use(
      http.post("/api/backup/upload", ({ request }) => {
        const q = new URL(request.url).searchParams;
        offsets.push(`${q.get("offset")} ${q.get("id")}`);
        return HttpResponse.json({ id: "up1" });
      }),
      http.post("/api/backup/restore", ({ request }) =>
        HttpResponse.json({ ok: true, tables: {}, files: 0, safetyBackup: new URL(request.url).search, restartRequired: true, client: { "collie:theme": "light" } }),
      ),
    );
    const progress: number[] = [];
    const file = new File([new Uint8Array(SLICE_BYTES + 1)], "b.json");
    const result = await restoreBackup(file, (p) => progress.push(p));
    expect(offsets).toEqual(["0 null", `${SLICE_BYTES} up1`]);
    expect(progress).toEqual([expect.closeTo(1), 1]);
    expect(result).toMatchObject({ safetyBackup: "?upload=up1", clientPrefs: 1 });
    expect(localStorage.getItem("collie:theme")).toBe("light");
  });

  it("a slice that fails stops the restore, says why and gives the upload up", async () => {
    let gone = "";
    server.use(
      http.post("/api/backup/upload", ({ request }) =>
        new URL(request.url).searchParams.get("id")
          ? HttpResponse.json({ ok: false, error: "disk full" }, { status: 500 })
          : HttpResponse.json({ id: "up1" }),
      ),
      http.delete("/api/backup/upload", ({ request }) => {
        gone = new URL(request.url).search;
        return HttpResponse.json({ ok: true });
      }),
    );
    await expect(restoreBackup(new File([new Uint8Array(SLICE_BYTES + 1)], "b.json"), () => {})).rejects.toThrow("disk full");
    await vi.waitFor(() => expect(gone).toBe("?id=up1"));
  });
});
