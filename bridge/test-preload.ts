// Loaded before every `bun test` (bunfig.toml).
import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// One temp dir per run, removed when it ends: the tests' own mkdtemp leftovers filled a 16 GB /tmp.
// The prefix stays short, unix socket paths are capped (~104 bytes).
// shortcut: `--bail` and a killed run skip this hook and leave their one dir; a wrapper script if that piles up.
const runDir = mkdtempSync(join(tmpdir(), "hw-"));
process.env.TMPDIR = process.env.TEMP = process.env.TMP = runDir;
afterAll(() => {
  try {
    rmSync(runDir, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    // Windows keeps a still-open database locked: never fail a green run over its leftovers.
    console.warn(`[test] ${runDir} not removed: ${error}`);
  }
});

// Imported after TMPDIR is set, so nothing can read the old one while loading.
const { usageTracker } = await import("./usage.ts");

// `trustFolder` writes $CLAUDE_CONFIG_DIR/.claude.json.
process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "collie-claude-"));

// Nor the real account's quota: a lot launched by a test ran `claude -p /usage` and left the week's gauge
// in the shared tracker, pausing the objectives of whichever file ran next.
Object.assign(usageTracker, { read: async () => null });
