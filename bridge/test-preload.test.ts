import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A run of its own, with an empty temp dir: whatever its tests leave behind must be gone when it ends.
test.each([
  ["passes", 0],
  ["fails", 1],
])("a run that %s leaves nothing in the temp dir", (_, status) => {
  const root = mkdtempSync(join(tmpdir(), "p-"));
  const sandbox = mkdtempSync(join(tmpdir(), "s-"));
  writeFileSync(
    join(root, "leak.test.ts"),
    `import { expect, test } from "bun:test";
     import { mkdtempSync } from "node:fs";
     import { tmpdir } from "node:os";
     import { join } from "node:path";
     test("leak", () => { mkdtempSync(join(tmpdir(), "leak-")); expect(${status}).toBe(0); });`,
  );
  const run = Bun.spawnSync([process.execPath, "test", "--preload", join(import.meta.dir, "test-preload.ts"), "./leak.test.ts"], {
    cwd: root,
    env: { ...process.env, TMPDIR: sandbox, TEMP: sandbox, TMP: sandbox },
  });
  expect(run.exitCode).toBe(status);
  expect(readdirSync(sandbox)).toEqual([]);
  rmSync(root, { recursive: true, force: true });
});
