// Two OpenCode versions share one background service and stop each other (docs/revues/opencode-mini.md,
// finding 3). Read-only, on request: programs on disk and the end of OpenCode's log. Nothing is run.

import { access, constants, open, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

import { defaultOpenCodeDbPath } from "./opencode-usage.ts";

export interface OpenCodeConflict {
  versions: string[];
  paths: string[];
}

const RECENT_MS = 3_600_000;
// shortcut: an hour busier than this hides the older start (no alert, never a false one).
const TAIL_BYTES = 4 * 1024 * 1024;
const STARTING = /^timestamp=(\S+) level=\S+ run=\S+ message="cli starting" version=(\S+)/gm;

/** Each distinct `opencode` program, links followed, under the path it was first found at. */
export async function programs(dirs: string[]): Promise<string[]> {
  const found = new Map<string, string>();
  for (const dir of dirs) {
    const path = join(dir, "opencode");
    try {
      await access(path, constants.X_OK);
      const real = await realpath(path);
      if ((await stat(real)).isFile() && !found.has(real)) found.set(real, path);
    } catch {
      // not there
    }
  }
  return [...found.values()];
}

/** The versions that started within the hour. Empty when the log is absent or written another way. */
async function recentVersions(log: string, now: number): Promise<string[]> {
  try {
    const file = await open(log, "r");
    try {
      const { size } = await file.stat();
      const buf = Buffer.alloc(Math.min(size, TAIL_BYTES));
      const { bytesRead } = await file.read(buf, 0, buf.length, size - buf.length);
      const seen = new Set<string>();
      for (const [, at, version] of buf.toString("utf8", 0, bytesRead).matchAll(STARTING)) {
        if (now - Date.parse(at!) <= RECENT_MS) seen.add(version!);
      }
      return [...seen].sort();
    } finally {
      await file.close();
    }
  } catch {
    return [];
  }
}

/** Null unless proven: two different programs AND two versions in the log. */
/** Where `opencode` may come from here: the bridge's PATH is not always the terminal's. */
export function openCodeDirs(env: Record<string, string | undefined>, home: string): string[] {
  return [...(env.PATH ?? "").split(delimiter).filter(Boolean), join(home, ".opencode", "bin")];
}

export async function readOpenCodeConflict({
  env = process.env as Record<string, string | undefined>,
  home = homedir(),
  now = Date.now(),
} = {}): Promise<OpenCodeConflict | null> {
  const paths = await programs(openCodeDirs(env, home));
  if (paths.length < 2) return null;
  const versions = await recentVersions(join(defaultOpenCodeDbPath(process.platform, env, home), "log", "opencode.log"), now);
  return versions.length < 2 ? null : { versions, paths };
}
