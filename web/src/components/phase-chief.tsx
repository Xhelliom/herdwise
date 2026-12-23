// A phase's chief on the Project page (ADR 0087): who it is and how it is doing, in words; a tap opens
// its conversation. No screen of its own: phases are what one follows, not teams.
import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Link, useRouteLoaderData } from "react-router";

import { AgentSign } from "@/components/actor-token";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { stateOf } from "@/lib/agent-identity";
import { boardErrorMessage, startPhaseChief, type Phase } from "@/lib/board";
import { ROOT_ROUTE_ID, type HomeData } from "@/lib/loaders";
import { panePath } from "@/lib/nav";
import { setStatus } from "@/lib/status";
import { cn } from "@/lib/utils";

const TONE = { needs: "text-status-blocked", working: "text-status-working", idle: "text-muted-foreground", stopped: "text-muted-foreground", unknown: "text-muted-foreground" } as const;

export function PhaseChief({ phase, onChanged }: { phase: Phase; onChanged: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const root = useRouteLoaderData(ROOT_ROUTE_ID) as HomeData | undefined;
  const { chief } = phase;
  // Undefined: a bridge that knows nothing of chiefs.
  if (chief === undefined || phase.closedAt != null) return null;

  const start = async () => {
    setBusy(true);
    try {
      const { name } = await startPhaseChief(phase.id);
      setStatus(t("chief.started", { name }), "success");
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  const startButton = (label: string) => (
    <Button variant="outline" size="sm" disabled={busy} onClick={() => void start()} className="h-11 self-start text-sm sm:h-8">
      {busy ? t("chief.starting") : label}
    </Button>
  );
  if (!chief) return startButton(t("chief.assign"));

  const agent = root?.agents.find((a) => a.paneId === chief.paneId);
  const state = chief.alive === false ? "stopped" : agent ? stateOf(agent) : "unknown";
  const said = t(`chief.state.${state}`);
  const face = (
    <>
      <AgentSign />
      <span className="min-w-0 truncate font-semibold">{chief.name}</span>
      <span className={cn("shrink-0 text-[13px]", TONE[state])}>{said}</span>
    </>
  );
  const box = "inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 text-sm sm:min-h-8";
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {chief.paneId ? (
        <Link to={panePath(chief.paneId, root?.session)} aria-label={t("chief.open", { name: chief.name, state: said })} className={cn(box, "rounded-sm border bg-background pl-2.5 pr-1.5 shadow-xs hover:bg-accent")}>
          {face}
          <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </Link>
      ) : (
        <span className={box}>{face}</span>
      )}
      {chief.alive === false && startButton(t("chief.restart", { name: chief.name }))}
    </div>
  );
}
