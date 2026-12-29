// @vitest-environment node
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { claudeAdapter } from "./claude";
import { openCodeAdapter } from "./opencode";
import { describeAdapterConformance, isValidHerdrKey } from "./conformance";

// The Claude adapter is the reference implementation the conformance suite gates. The fixture
// cohorts are derived from the byte-faithful corpus (web/src/fixtures/panes/claude--*.txt) by
// GLOBBING it, so a newly-captured dialog is covered the moment it lands — including the multiSelect
// captures whose block may still be wiring up (a not-yet-detecting own fixture is tolerated by the
// suite, see conformance.ts). Each adapter's fixtures are the other's foreign cohort.

const PANES_DIR = join(import.meta.dirname, "..", "..", "fixtures", "panes");

// The neutral (no-dialog) Claude states: they must never lift an interactive block. Includes the
// in-flight-send captures — a `❯ …` input box (with or without a slash-autocomplete menu above it) is
// composer chrome, not a dialog, so it must stay raw. The wrapped-draft capture is the same: a
// (multi-line) input box, stripped as chrome, never lifted.
const NEUTRAL = [
  "claude--working.txt",
  "claude--fresh-idle.txt",
  "claude--done.txt",
  "claude--send-inflight.txt",
  "claude--rename-resolved.txt",
  "claude--draft-wrapped.txt",
  // The multi-server MCP checklist: no grammar reads it (Space-toggle rows), so it stays raw and the
  // reading-mode banner shows it with raw keys instead.
  "claude--v2318-mcp-checklist.txt",
  // Input boxes with the background-agents footer below them — still composer chrome (stripped), not a
  // dialog, so they must stay raw / lift no interactive block.
  "claude--draft-footer-empty.txt",
  "claude--draft-footer-single.txt",
  "claude--draft-footer-wrapped.txt",
  "claude--draft-agents.txt",
  // /effort is a ←/→ slider, not a list: no grammar reads it.
  "claude--v2341-effort.txt",
];

const allClaudeFixtures = readdirSync(PANES_DIR)
  .filter((f) => f.startsWith("claude--") && f.endsWith(".txt"))
  .sort();

const ownFixtures = allClaudeFixtures.filter((f) => !NEUTRAL.includes(f));
const neutralFixtures = allClaudeFixtures.filter((f) => NEUTRAL.includes(f));

// OpenCode mini: at rest, and the two screens that take a text (nothing to tap there).
const OPENCODE_NEUTRAL = ["idle", "permission-reject", "question-freetext"].map((n) => `opencode--v267-${n}.txt`);
const openCodeFixtures = readdirSync(PANES_DIR).filter((f) => f.startsWith("opencode--")).sort();

describeAdapterConformance(claudeAdapter, { ownFixtures, foreignFixtures: openCodeFixtures, neutralFixtures });
describeAdapterConformance(openCodeAdapter, {
  ownFixtures: openCodeFixtures.filter((f) => !OPENCODE_NEUTRAL.includes(f)),
  foreignFixtures: allClaudeFixtures,
  neutralFixtures: OPENCODE_NEUTRAL,
});

// A focused unit test of the grammar validator itself — the load-bearing helper the suite leans on.
describe("isValidHerdrKey", () => {
  it("accepts single literal chars, bare special keys, and modifier chords", () => {
    for (const key of [
      "0",
      "9",
      "n",
      "y",
      "Enter",
      "Escape",
      "Tab",
      "Backspace",
      "Up",
      "Down",
      "Left",
      "Right",
      "Space",
      "shift+tab",
      "ctrl+c",
      "ctrl+k",
      "ctrl+left",
      "F5",
    ]) {
      expect(isValidHerdrKey(key), key).toBe(true);
    }
  });

  it("rejects multi-char digit runs and the unsupported paging/edit keys", () => {
    for (const key of ["10", "42", "PageUp", "PageDown", "Home", "End", "Insert", "Delete", "", "C-c"]) {
      expect(isValidHerdrKey(key), key).toBe(false);
    }
  });
});
