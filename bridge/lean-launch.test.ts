import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { leanArgs, leanConfig, readLeanSources } from "./lean-launch.ts";

const src = {
  mcpServers: { zeta: { command: "z" }, atelier: { command: "c" }, "collie-board": { command: "old" } },
  enabledPlugins: { "stripe@official": true, "linter@skillsmith": true, "off@x": false },
};
const board = { command: "bun" };

describe("leanConfig", () => {
  test("a repo with no setting: the board's server only, every enabled plugin off", () => {
    expect(leanConfig(src, [], board)).toEqual({
      mcp: { mcpServers: { herdwise: board } },
      settings: { prefersReducedMotion: true, enabledPlugins: { "stripe@official": false, "linter@skillsmith": false } },
    });
  });

  test("a kept name keeps that server or plugin, and the board's own server always wins", () => {
    const { mcp, settings } = leanConfig(src, ["atelier", "stripe", "herdwise"], board);
    expect(mcp).toEqual({ mcpServers: { herdwise: board, atelier: { command: "c" } } });
    expect(settings).toEqual({ prefersReducedMotion: true, enabledPlugins: { "linter@skillsmith": false } });
  });

  test("the board's server registered under its old name is never loaded beside the new one", () => {
    expect(leanConfig(src, ["collie-board"], board).mcp).toEqual({ mcpServers: { herdwise: board } });
  });

  test("nothing to turn off: the animations alone (their welcome screen held the first prompt back)", () => {
    expect(leanConfig({ mcpServers: {}, enabledPlugins: {} }, [], board).settings).toEqual({ prefersReducedMotion: true, enabledPlugins: {} });
  });
});

describe("readLeanSources / leanArgs", () => {
  const home = mkdtempSync(join(tmpdir(), "lean-"));
  const repo = join(home, "repo");
  mkdirSync(join(repo, ".claude"), { recursive: true });
  writeFileSync(join(home, ".claude.json"), JSON.stringify({ mcpServers: { zeta: { command: "z" } }, projects: { [repo]: { mcpServers: { atelier: { command: "c" } } } } }));
  writeFileSync(join(home, "settings.json"), JSON.stringify({ enabledPlugins: { "stripe@official": true } }));
  writeFileSync(join(repo, ".mcp.json"), JSON.stringify({ mcpServers: { local: { command: "l" } } }));

  test("reads user, project and .mcp.json servers, and the user's plugins", () => {
    const s = readLeanSources(repo, repo, home);
    expect(Object.keys(s.mcpServers).sort()).toEqual(["atelier", "local", "zeta"]);
    expect(s.enabledPlugins).toEqual({ "stripe@official": true });
  });

  test("only claude gets flags; the files hold what the launch loads", () => {
    expect(leanArgs("opencode", { stateDir: home, port: 1 }, repo, [])).toEqual([]);
    const prev = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = home;
    try {
      const args = leanArgs("claude", { stateDir: home, port: 9999 }, repo, ["atelier"]);
      expect(args[0]).toBe("--strict-mcp-config");
      const mcp = JSON.parse(readFileSync(args[2]!, "utf8"));
      expect(Object.keys(mcp.mcpServers)).toEqual(["herdwise", "atelier"]);
      expect(mcp.mcpServers.herdwise.env.HERDWISE_PORT).toBe("9999");
      expect(JSON.parse(readFileSync(args[4]!, "utf8"))).toEqual({ prefersReducedMotion: true, enabledPlugins: { "stripe@official": false } });
    } finally {
      if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = prev;
    }
  });

  test("a spec naming frontend-design keeps that plugin; one that does not stays lean", () => {
    writeFileSync(join(home, "settings.json"), JSON.stringify({ enabledPlugins: { "stripe@official": true, "frontend-design@official": true } }));
    const prev = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = home;
    try {
      const off = (args: string[]) => JSON.parse(readFileSync(args[4]!, "utf8")).enabledPlugins;
      const ui = leanArgs("claude", { stateDir: home, port: 1 }, repo, [], repo, "Skill frontend-design en tête. Refaire la carte.");
      const plain = leanArgs("claude", { stateDir: home, port: 1 }, repo, [], repo, "Corriger le parseur.");
      expect(off(ui)).toEqual({ "stripe@official": false });
      expect(off(plain)).toEqual({ "stripe@official": false, "frontend-design@official": false });
      expect(ui[4]).not.toBe(plain[4]);
    } finally {
      writeFileSync(join(home, "settings.json"), JSON.stringify({ enabledPlugins: { "stripe@official": true } }));
      if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = prev;
    }
  });
});
