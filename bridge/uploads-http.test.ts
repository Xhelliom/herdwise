// The upload route over the real server: any file, its cleaned name, its mode, the 25 MB cap.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFile, stat } from "node:fs/promises";
import { basename, dirname } from "node:path";

import { startTestServer } from "./test-server.ts";
import { MAX_UPLOAD_BYTES } from "./uploads.ts";

let srv: ReturnType<typeof startTestServer>;
beforeAll(() => void (srv = startTestServer()));
afterAll(() => void srv.stop());

async function send(file: File) {
  const fd = new FormData();
  fd.append("file", file);
  // A 413 leaves the body unread: that connection must not serve the next request.
  const res = await fetch(`${srv.url}/api/pane/w1%3Ap1/upload`, { method: "POST", body: fd, keepalive: false });
  return { status: res.status, body: (await res.json()) as { ok: boolean; path: string; error: string } };
}

test("a PDF and a text file are saved under their own name, readable by the owner alone", async () => {
  for (const file of [new File(["%PDF"], "Relevé 2026.pdf", { type: "application/pdf" }), new File(["a"], "notes.txt", { type: "text/plain" })]) {
    const { body } = await send(file);
    expect(body.ok).toBe(true);
    expect(basename(body.path)).toMatch(/^w1_p1-[a-z0-9]+-[0-9a-f]{8}-(Releve_2026\.pdf|notes\.txt)$/);
    expect(await readFile(body.path, "utf8")).toBe(await file.text());
    if (process.platform !== "win32") expect((await stat(body.path)).mode & 0o777).toBe(0o600);
  }
});

test("a hostile name stays in the uploads folder", async () => {
  for (const name of ["../../etc/passwd", "..\\..\\evil.sh", ".bashrc", "..", "a".repeat(400) + ".csv", "$(id);`x`\n.txt"]) {
    const { body } = await send(new File(["x"], name));
    expect(body.ok).toBe(true);
    expect(basename(dirname(body.path))).toBe("uploads");
    expect(basename(body.path)).toMatch(/^[A-Za-z0-9._-]{1,200}$/);
  }
});

test("the cap: refused on the announced size, and on the real one", async () => {
  const slack = await send(new File([new Uint8Array(MAX_UPLOAD_BYTES + 1)], "big.bin"));
  expect(slack.body).toEqual({ ok: false, error: "file too large (max 25 MB)" } as never);
  const announced = await send(new File([new Uint8Array(MAX_UPLOAD_BYTES + 100_000)], "big.bin"));
  expect(announced.status).toBe(413);
  expect(announced.body.error).toBe("file too large (max 25 MB)");
});
