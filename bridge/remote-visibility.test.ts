import { describe, expect, test } from "bun:test";

import { remoteVisibility } from "./remote-visibility.ts";
import type { GitRunner } from "./git.ts";

const run = (ok: boolean, stdout: string): GitRunner => async () => ({ ok, stdout, stderr: "" });
const gh = (byRepo: Record<string, string>): GitRunner => async (args) => {
  const v = byRepo[args[2]!];
  return { ok: v !== undefined, stdout: v === undefined ? "" : JSON.stringify({ visibility: v }), stderr: "" };
};

describe("remoteVisibility", () => {
  const ask = (urls: string, repos: Record<string, string>) => remoteVisibility("/r", "origin", run(true, urls), gh(repos));

  test("asks gh about the remote's GitHub repo", async () => {
    expect(await ask("git@github.com:O/R.git\n", { "github.com/o/r": "PUBLIC" })).toBe("public");
    expect(await ask("https://github.com/o/r\n", { "github.com/o/r": "PRIVATE" })).toBe("private");
    expect(await ask("https://github.com/o/r\n", { "github.com/o/r": "INTERNAL" })).toBe("private");
  });

  test("one public push URL is enough", async () => {
    expect(await ask("https://github.com/o/a\nhttps://github.com/o/b\n", { "github.com/o/a": "PRIVATE", "github.com/o/b": "PUBLIC" })).toBe("public");
  });

  test("unknown, never guessed: not GitHub, gh failing or unreadable, no URL", async () => {
    expect(await ask("https://gitlab.com/o/r\n", { "gitlab.com/o/r": "PUBLIC" })).toBe("unknown");
    expect(await ask("/tmp/bare.git\n", {})).toBe("unknown");
    expect(await ask("https://github.com/o/r\n", {})).toBe("unknown");
    expect(await ask("https://github.com/o/r\n", { "github.com/o/r": "???" })).toBe("unknown");
    expect(await ask("", {})).toBe("unknown");
    const boom: GitRunner = async () => {
      throw new Error("no gh");
    };
    expect(await remoteVisibility("/r", "origin", run(true, "https://github.com/o/r\n"), boom)).toBe("unknown");
  });
});
