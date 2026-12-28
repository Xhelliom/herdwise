// `/api/phases/<id>/chief` — start a phase's chief (POST), and its note (`/memory`, GET and PUT). ADR 0087.

import type { BoardContext } from "./board-routes.ts";
import { MEMORY_MAX_CHARS } from "./db.ts";
import { findOrchestrator } from "./orchestrator.ts";
import { repoRootOf } from "./orchestrator-routes.ts";
import { findChief, startChief } from "./phase-chief.ts";
import { ClaudeTranscriptSource } from "./transcript.ts";

const CHIEF_ROUTE = /^\/api\/phases\/([^/]+)\/chief(\/memory)?$/;

/** `pane` is the caller's `x-herdwise-pane`. Null: not ours. */
export async function handlePhaseChiefRoute(pathname: string, req: Request, ctx: BoardContext, pane: string | null): Promise<Response | null> {
  const m = CHIEF_ROUTE.exec(pathname);
  if (!m) return null;
  const { db } = ctx;
  const phase = db.getPhase(m[1]!);
  const audit = (action: string, detail: Record<string, unknown>) =>
    ctx.audit.record({ action, session: ctx.session, device: ctx.device, detail: { phaseId: m[1]!, ...detail, ...(pane ? { pane } : {}) } });

  if (m[2] && req.method === "GET") {
    const denied = ctx.guard("read");
    if (denied) return denied;
    if (!phase) return ctx.text("phase not found", 404);
    return ctx.json({ memory: db.getPhaseChief(phase.id) });
  }
  if (req.method !== (m[2] ? "PUT" : "POST")) return ctx.text("method not allowed", 405);
  const denied = ctx.guard("write");
  if (denied) return denied;
  if (!phase) return ctx.text("phase not found", 404);
  const snap = ctx.engine.current();
  const up = snap.bridge !== "disconnected";

  if (m[2]) {
    if (pane && !(up && findChief(snap, db, phase) === pane)) return ctx.text("a phase's note is written by its chief", 403);
    const b = (await req.json().catch(() => null)) as { note?: unknown } | null;
    if (typeof b?.note !== "string" || b.note.length > MEMORY_MAX_CHARS) return ctx.text(`note must be text of at most ${MEMORY_MAX_CHARS} characters`, 400);
    const memory = db.putPhaseChiefNote(phase.id, b.note.trim());
    if (!memory) return ctx.text("this phase never had a chief", 409);
    audit("phase.chief_memory", { chars: memory.note.length });
    return ctx.json({ memory });
  }

  if (pane && !(up && db.autonomyOf(phase.repoPath).enabled && findOrchestrator(snap, phase.repoPath) === pane))
    return ctx.text("starting a phase's chief is the operator's gesture, or the repo's orchestrator's while autonomy is on", 403);
  if (pane && !db.autonomyOf(phase.repoPath).phaseChiefs)
    return ctx.text("« Chefs de phase automatiques » (Automatic phase chiefs) is off for this repo: only the operator starts a chief", 403);
  if (phase.closedAt !== null) return ctx.text("phase is already validated", 409);
  if (!repoRootOf(phase.repoPath)) return ctx.text("the phase's repo is not the root of a repository on this machine", 400);
  // An unread herd would hide a chief already there.
  if (!up) return ctx.text("herdr is not connected", 503);
  try {
    const r = await startChief(
      {
        db,
        herdr: ctx.herdr,
        cfg: ctx.cfg,
        snapshot: () => ctx.engine.current(),
        adapters: ctx.adapters,
        // The test contexts carry no transcript root: no lookup, a fresh start.
        ...(ctx.cfg.transcriptRoot ? { transcripts: new ClaudeTranscriptSource(ctx.cfg.transcriptRoot) } : {}),
      },
      phase,
    );
    if (!r.ok) return ctx.json({ ok: false, error: r.why, kind: "limit" }, 409);
    audit("phase.chief_start", { name: r.name, started: r.started });
    return ctx.json(r);
  } catch (err) {
    return ctx.json({ ok: false, error: (err as Error).message, kind: "herdr" }, 502);
  }
}
