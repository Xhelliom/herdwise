// The short name the operator gives this machine, shown in the header and on the installed app. Display
// only: pairing keeps its own identity (PeerStore.ownName), so renaming never breaks a link.

import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { PANE_HEADER } from "./board-routes.ts";

export const MAX_SHORT_NAME = 12;

const file = (stateDir: string) => join(stateDir, "machine-name.json");

/** Read from disk each time, so a restored backup applies at once. "" when none. */
export async function loadShortName(stateDir: string): Promise<string> {
  const s = (await readFile(file(stateDir), "utf8").then(JSON.parse).catch(() => ({}))) as { shortName?: unknown };
  return typeof s.shortName === "string" ? s.shortName : "";
}

export interface MachineNameDeps {
  stateDir: string;
  guard: (level: "read" | "write") => Response | null;
  audit: (action: string, detail: Record<string, unknown>) => void;
  json: (data: unknown, status?: number) => Response;
  text: (body: string, status: number) => Response;
}

export async function handleMachineNameRoute(pathname: string, req: Request, d: MachineNameDeps): Promise<Response | null> {
  if (pathname !== "/api/machine-name") return null;
  if (req.method !== "GET" && req.method !== "POST") return d.text("method not allowed", 405);
  const denied = d.guard(req.method === "GET" ? "read" : "write");
  if (denied) return denied;
  if (req.method === "GET") return d.json({ shortName: await loadShortName(d.stateDir) });
  if (req.headers.get(PANE_HEADER)?.trim()) return d.text("the machine's name is the operator's setting — an agent pane may not touch it", 403);

  const { shortName } = ((await req.json().catch(() => null)) ?? {}) as { shortName?: unknown };
  const name = typeof shortName === "string" ? shortName.trim() : null;
  if (name === null || [...name].length > MAX_SHORT_NAME || /\p{Cc}/u.test(shortName as string))
    return d.json({ ok: false, error: `shortName: a string of ${MAX_SHORT_NAME} characters at most, without control characters` }, 400);
  const tmp = `${file(d.stateDir)}.tmp`;
  await writeFile(tmp, JSON.stringify({ shortName: name }), { mode: 0o600 });
  await rename(tmp, file(d.stateDir));
  d.audit("machine.name", { shortName: name });
  return d.json({ ok: true, shortName: name });
}

/** The built manifest under this machine's name. `id`, `start_url` and `scope` stay: an installed app remains the same app. */
export async function renameManifest(res: Response, shortName: string): Promise<Response> {
  if (!shortName || !res.ok) return res;
  const name = `Herdwise ${shortName}`;
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  return new Response(JSON.stringify({ ...((await res.json()) as object), name, short_name: name }), { headers });
}
