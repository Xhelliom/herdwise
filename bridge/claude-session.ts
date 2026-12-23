// Claude Code writes `~/.claude/sessions/<pid>.json` for each running process and rewrites its
// `sessionId` when the conversation changes (measured on 2.1.357, `/clear` included). It is the only
// per-terminal source of that id under hc, which reports none — so two agents sharing a directory
// can be told apart without guessing.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { isSessionId } from "./transcript.ts";

/** The conversation the Claude process `pid` is in, or null when its file doesn't say. */
export async function claudeSessionId(dir: string, pid: number): Promise<string | null> {
  try {
    const { sessionId } = JSON.parse(await readFile(join(dir, `${pid}.json`), "utf8")) as { sessionId?: unknown };
    return typeof sessionId === "string" && isSessionId(sessionId) ? sessionId : null;
  } catch {
    return null;
  }
}
