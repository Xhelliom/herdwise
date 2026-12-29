import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readOpenCodeConflict } from "./opencode-conflict.ts";

const root = mkdtempSync(join(tmpdir(), "oc-conflict-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const NOW = Date.parse("2026-12-29T18:00:00Z");
const line = (at: string, version: string) =>
  `timestamp=2026-12-29T${at}.000Z level=INFO run=ab12 message="cli starting" version=${version} channel=latest local=false args="[]" role=cli\n`;
const BOTH = line("17:10:00", "2.0.12") + line("17:50:00", "2.6.7");

let n = 0;
/** A sandbox: `~/.opencode/bin/opencode`, a second one on PATH (a copy, a link, or none) and a log. */
function box(second: "copy" | "link" | "none", log: string | null) {
  const home = join(root, String(n++));
  const own = join(home, ".opencode/bin");
  const sys = join(home, "usr/bin");
  mkdirSync(own, { recursive: true });
  mkdirSync(sys, { recursive: true });
  // Running it would leave a mark.
  const program = `#!/bin/sh\ntouch ${join(home, "ran")}\n`;
  const exe = (p: string) => (writeFileSync(p, program), chmodSync(p, 0o755));
  exe(join(own, "opencode"));
  if (second === "copy") exe(join(sys, "opencode"));
  if (second === "link") symlinkSync(join(own, "opencode"), join(sys, "opencode"));
  if (log !== null) {
    mkdirSync(join(home, ".local/share/opencode/log"), { recursive: true });
    writeFileSync(join(home, ".local/share/opencode/log/opencode.log"), log);
  }
  return { home, own, sys, read: () => readOpenCodeConflict({ env: { PATH: `${sys}:/nowhere` }, home, now: NOW }) };
}

describe("readOpenCodeConflict", () => {
  test("two files and two versions within the hour: versions and paths, nothing run", async () => {
    const b = box("copy", BOTH);
    expect(await b.read()).toEqual({ versions: ["2.0.12", "2.6.7"], paths: [join(b.sys, "opencode"), join(b.own, "opencode")] });
    expect(existsSync(join(b.home, "ran"))).toBe(false);
  });

  test("no alert: one version, an old second version, a link, one program", async () => {
    expect(await box("copy", line("17:10:00", "2.6.7") + line("17:50:00", "2.6.7")).read()).toBeNull();
    expect(await box("copy", line("16:10:00", "2.0.12") + line("17:50:00", "2.6.7")).read()).toBeNull();
    expect(await box("link", BOTH).read()).toBeNull();
    expect(await box("none", BOTH).read()).toBeNull();
  });

  test("no alert: missing log, unknown format, a quoted line inside another one", async () => {
    expect(await box("copy", null).read()).toBeNull();
    expect(await box("copy", "2026-12-29 17:50 starting 2.0.12\n2026-12-29 17:51 starting 2.6.7\n").read()).toBeNull();
    expect(await box("copy", line("17:50:00", "2.6.7") + `timestamp=x message="tool" out="${line("17:10:00", "2.0.12").trim()}"\n`).read()).toBeNull();
  });

  test("only the end of a big log is read", async () => {
    const filler = "x".repeat(1024) + "\n";
    expect(await box("copy", line("17:10:00", "2.0.12") + filler.repeat(5000) + line("17:50:00", "2.6.7")).read()).toBeNull();
    expect(await box("copy", filler.repeat(5000) + BOTH).read()).not.toBeNull();
  });
});
