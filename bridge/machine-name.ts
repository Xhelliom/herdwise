// The short name and the dog the operator gives this machine: the name in the header and on the installed
// app, the dog as that app's icon and the tab's. Display only: pairing keeps its own identity (PeerStore.ownName), so renaming never breaks a link.

import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { PANE_HEADER } from "./board-routes.ts";

export const MAX_SHORT_NAME = 12;

/** The app icons to pick from (docs/media/README.md), the default first. Mirrored by web/src/lib/peers.ts. */
export const DOGS = ["kelpie", "corgi", "beauceron", "bobtail", "bouvier"] as const;
export type Dog = (typeof DOGS)[number];
const isDog = (v: unknown): v is Dog => (DOGS as readonly unknown[]).includes(v);

export interface Machine {
  shortName: string;
  icon: Dog;
}

const file = (stateDir: string) => join(stateDir, "machine-name.json");

/** Read from disk each time, so a restored backup applies at once. "" and the kelpie when none. */
export async function loadMachine(stateDir: string): Promise<Machine> {
  const s = (await readFile(file(stateDir), "utf8").then(JSON.parse).catch(() => ({}))) as { shortName?: unknown; icon?: unknown };
  return { shortName: typeof s.shortName === "string" ? s.shortName : "", icon: isDog(s.icon) ? s.icon : "kelpie" };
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
  if (req.method === "GET") return d.json(await loadMachine(d.stateDir));
  if (req.headers.get(PANE_HEADER)?.trim()) return d.text("the machine's name and icon are the operator's setting — an agent pane may not touch it", 403);

  // Either field alone: the other keeps its saved value.
  const body = ((await req.json().catch(() => null)) ?? {}) as { shortName?: unknown; icon?: unknown };
  if (body.shortName === undefined && body.icon === undefined) return d.json({ ok: false, error: "shortName or icon required" }, 400);
  const { shortName, icon } = { ...(await loadMachine(d.stateDir)), ...body };
  const name = typeof shortName === "string" ? shortName.trim() : null;
  if (name === null || [...name].length > MAX_SHORT_NAME || /\p{Cc}/u.test(shortName as string))
    return d.json({ ok: false, error: `shortName: a string of ${MAX_SHORT_NAME} characters at most, without control characters` }, 400);
  if (!isDog(icon)) return d.json({ ok: false, error: `icon: one of ${DOGS.join(", ")}` }, 400);
  const machine: Machine = { shortName: name, icon };
  const tmp = `${file(d.stateDir)}.tmp`;
  await writeFile(tmp, JSON.stringify(machine), { mode: 0o600 });
  await rename(tmp, file(d.stateDir));
  d.audit("machine.name", { ...machine });
  return d.json({ ok: true, ...machine });
}

/** Every dog has its own addresses: Chrome offers an installed app a new icon only when its URL changes. */
const iconPath = (path: string, icon: Dog) => (icon === "kelpie" ? path : `/icons/${icon}${path}`);

function rewritten(res: Response, body: string): Response {
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  return new Response(body, { headers });
}

/** The built manifest under this machine's name and dog. `id`, `start_url` and `scope` stay: an installed app remains the same app. */
export async function machineManifest(res: Response, { shortName, icon }: Machine): Promise<Response> {
  if ((!shortName && icon === "kelpie") || !res.ok) return res;
  const manifest = (await res.json()) as { icons?: { src: string }[] };
  const name = `Herdwise ${shortName}`;
  return rewritten(
    res,
    JSON.stringify({
      ...manifest,
      ...(shortName && { name, short_name: name }),
      icons: manifest.icons?.map((i) => ({ ...i, src: iconPath(i.src, icon) })),
    }),
  );
}

/** The page with this machine's tab and iOS icons. A copy the service worker precached is corrected by web/src/lib/peers.ts. */
export async function machineHtml(res: Response, icon: Dog): Promise<Response> {
  if (icon === "kelpie" || !res.ok || !res.headers.get("content-type")?.startsWith("text/html")) return res;
  return rewritten(res, (await res.text()).replace(/href="(\/(?:favicon|apple-touch-icon)[^"]*)"/g, (_, path: string) => `href="${iconPath(path, icon)}"`));
}
