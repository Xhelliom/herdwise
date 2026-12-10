// `/api/help` — the « Aide » agent (ADR 0066). GET reads whether it lives; POST starts (or adopts) it.
// Only that POST ever starts one, and only from the operator's screen: its cost is their quota.

import type { BoardContext } from "./board-routes.ts";
import { PANE_HEADER } from "./board-routes.ts";
import { findHelp, startHelp } from "./help-agent.ts";
import { claudeAuth } from "./usage.ts";

export const HELP_ROUTE = "/api/help";

export async function handleHelpRoute(pathname: string, req: Request, ctx: BoardContext, auth = claudeAuth): Promise<Response | null> {
  if (pathname !== HELP_ROUTE) return null;
  if (req.method === "GET") {
    const denied = ctx.guard("read");
    if (denied) return denied;
    const snap = ctx.engine.current();
    const paneId = snap.bridge === "disconnected" ? null : findHelp(snap);
    return ctx.json({
      paneId,
      running: paneId !== null,
      working: snap.agents.some((a) => a.paneId === paneId && a.status === "working"),
      ...(paneId && ctx.paneModel?.(paneId)),
    });
  }
  if (req.method !== "POST") return ctx.text("method not allowed", 405);
  // The help agent never starts a help agent, nor does any other agent: the operator's tap only.
  if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("starting the help agent is the operator's gesture — an agent pane may not", 403);
  const denied = ctx.guard("write");
  if (denied) return denied;
  if (ctx.cfg.boardAgentKind === "claude" && !findHelp(ctx.engine.current())) {
    const state = await auth();
    if (state !== "ok")
      return ctx.json({ ok: false, error: `the help agent needs Claude Code signed in on this machine (${state === "missing" ? "not installed" : "not signed in"})`, kind: `claude-${state}` }, 409);
  }
  try {
    const r = await startHelp({ herdr: ctx.herdr, cfg: ctx.cfg, snapshot: () => ctx.engine.current(), adapters: ctx.adapters });
    ctx.audit.record({ action: "help.start", session: ctx.session, device: ctx.device, detail: { started: r.started } });
    return ctx.json({ ok: true, paneId: r.paneId, started: r.started });
  } catch (err) {
    return ctx.json({ ok: false, error: (err as Error).message, kind: "herdr" }, 502);
  }
}
