import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { parseAnsi } from "../../ansi";
import { splitLines } from "../../blocks";
import { claudeBuildBlocks } from ".";
import { detectPromptSelect } from "./prompt-select";

const PANES_DIR = join(import.meta.dirname, "..", "..", "..", "fixtures", "panes");
const text = (name: string) => readFileSync(join(PANES_DIR, name), "utf8");
const lines = (s: string) => splitLines(parseAnsi(s));
const detect = (name: string) => detectPromptSelect(lines(text(name)));

describe("the /model picker", () => {
  it("lifts every row, marks the current model, walks the pointer then Enter", () => {
    const model = detect("claude--v2341-model.txt")!;
    expect(model.family).toBe("picker");
    expect(model.options.map((o) => o.label)).toEqual([
      "Default (recommended)",
      "Opus 5.5",
      "Fable 5.2",
      "Sonnet 5.5",
      "Haiku 5.5",
      "More models",
    ]);
    expect(model.options.map((o) => o.current ?? false)).toEqual([false, false, true, false, false, false]);
    expect(model.options[1]!.description).toBe("For complex work and everyday tasks");
    expect(model.options[0]!.keys).toEqual(["Up", "Up", "Enter"]);
    expect(model.options[2]!.keys).toEqual(["Enter"]);
    expect(model.options[5]!.keys).toEqual(["Down", "Down", "Down", "Enter"]);
  });

  it("reads the unfolded list, past nine rows", () => {
    const model = detect("claude--v2341-model-expanded.txt")!;
    expect(model.options).toHaveLength(15);
    expect(model.options.at(-1)!.badge).toBe("14");
    expect(model.options.at(-1)!.label).toBe("Sonnet 4.6");
  });

  it("joins the wrapped descriptions and footer of a narrow pane", () => {
    const model = detect("claude--v2341-model--w46.txt")!;
    expect(model.options).toHaveLength(6);
    expect(model.options[1]!.description).toBe("For complex work and everyday tasks");
    expect(model.options[2]!.current).toBe(true);
  });

  it("is a prompt-select block, so the buttons render", () => {
    expect(claudeBuildBlocks(lines(text("claude--v2341-model.txt"))).at(-1)!.kind).toBe("prompt-select");
  });

  it("stays raw once scrolled up, on an unknown row, and on the /effort slider", () => {
    const screen = text("claude--v2341-model.txt");
    expect(detectPromptSelect(lines(`${screen.trimEnd()}\n\n● done`))).toBeNull();
    expect(detectPromptSelect(lines(screen.replace("    4.  Sonnet", "  ↓ 4.  Sonnet")))).toBeNull();
    expect(detect("claude--v2341-effort.txt")).toBeNull();
  });
});
