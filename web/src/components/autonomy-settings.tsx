import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";

import { useT } from "@/i18n";
import { Switch } from "@/components/ui/switch";
import { copyUnavailableTitle, useCopy } from "@/hooks/use-copy";
import {
  AUTONOMY_SECTION,
  boardErrorMessage,
  fetchAutonomy,
  fetchGoals,
  fetchPlanExport,
  fetchRepoIntegration,
  saveAutonomy,
  setPlanExport,
  setRepoIntegration,
  type Autonomy,
  type Goal,
  type RepoIntegration,
} from "@/lib/board";
import { setStatus } from "@/lib/status";
import { RepoModelSettings } from "@/components/repo-model-settings";
import { KeptMcpSettings } from "@/components/kept-mcp-settings";
import { MergePolicySettings } from "@/components/merge-policy-settings";
import { autonomyLevel, LEVEL_NAME, LEVEL_PATCH, type AutonomyLevel } from "@/lib/autonomy-level";
import { cn } from "@/lib/utils";

// The Claude Code allow rule an autonomous launch needs, or each one waits on a prompt in the
// orchestrator's pane. Shown, never written: the bridge does not touch the user's Claude settings.
// shortcut: the default port — the UI does not know HERDWISE_PORT; the hint says to adjust it.

export const LAUNCH_PERMISSION = "Bash(curl -s -X POST http://127.0.0.1:8788/api/runs/*/launch*)";

function LaunchPermission() {
  const t = useT();
  const { canCopy, copied, copy } = useCopy();
  return (
    <details className="rounded-lg border border-border px-2.5 py-2">
      <summary className="cursor-pointer">{t("orch.autoPermTitle")}</summary>
      <div className="flex flex-col gap-1.5 pt-2.5">
      <span className="text-xs">{t("orch.autoPerm")}</span>
      <div className="flex items-start gap-2">
        <code className="min-w-0 flex-1 break-all font-mono text-[11px]">{LAUNCH_PERMISSION}</code>
        <button
          type="button"
          disabled={!canCopy}
          onClick={() => void copy(LAUNCH_PERMISSION)}
          aria-label={t("orch.autoPermCopy")}
          title={canCopy ? LAUNCH_PERMISSION : copyUnavailableTitle()}
          className="inline-flex shrink-0 items-center gap-1 rounded-sm border border-border px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted/60 active:bg-muted disabled:pointer-events-none disabled:opacity-50"
        >
          {copied ? <Check className="size-3 text-status-done" /> : <Copy className="size-3" />}
          {copied ? t("card.copied") : t("orch.autoPermCopy")}
        </button>
      </div>
      <p className="text-xs text-muted-foreground">{t("orch.autoPermHint")}</p>
      </div>
    </details>
  );
}

// Typed in a local draft, saved when the field is left (or on Enter): typing « 12 » never saves 1, and
// the field can be emptied. The draft stays until the save answers, so the old value never flashes back.
function NumberField({
  id,
  value,
  max,
  disabled,
  onSave,
}: {
  id: string;
  value: number | null;
  max?: number;
  disabled?: boolean;
  onSave: (n: number) => Promise<void>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  async function commit() {
    if (draft === null) return;
    const n = Number(draft);
    if (Number.isInteger(n) && n >= 1 && (max === undefined || n <= max) && n !== value) await onSave(n);
    setDraft((d) => (d === draft ? null : d));
  }
  return (
    <input
      id={id}
      type="number"
      min={1}
      max={max}
      disabled={disabled}
      value={draft ?? value ?? ""}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      className="h-8 w-16 rounded-md border border-border bg-background px-2 text-sm disabled:opacity-50"
    />
  );
}

const LEVELS = [
  ["manual", "orch.levelManualHint"],
  ["careful", "orch.levelCarefulHint"],
  ["full", "orch.levelFullHint"],
] as const;

// How far the project's orchestrator may go without the operator (ADR 0030). The operator's screen
// alone: the bridge refuses this write from any agent pane. Off by default; the bounds are prudent
// (one lot, stop on red). A block of the project page — a setting of the project, not of the chat.
export function AutonomySettings({ repo }: { repo: string }) {
  const t = useT();
  const [a, setA] = useState<Autonomy | null>(null);
  const [integration, setIntegration] = useState<RepoIntegration | null>(null);
  const [planExport, setPlanExportOn] = useState<boolean | null>(null);
  const [goals, setGoals] = useState<Goal[]>([]);
  useEffect(() => {
    const ac = new AbortController();
    setA(null);
    setIntegration(null);
    setPlanExportOn(null);
    setGoals([]);
    fetchGoals(repo, ac.signal)
      .then((r) => setGoals(r.goals))
      .catch(() => {});
    fetchAutonomy(repo, ac.signal)
      .then((r) => setA(r.autonomy))
      .catch(() => {});
    fetchRepoIntegration(repo, ac.signal)
      .then((r) => setIntegration(r.integration))
      .catch(() => {});
    fetchPlanExport(repo, ac.signal)
      .then((r) => setPlanExportOn(r.enabled))
      .catch(() => {});
    return () => ac.abort();
  }, [repo]);

  if (!a) return null;

  async function save(patch: Partial<Pick<Autonomy, "enabled" | "maxChain" | "stopOnRed" | "startWhenIdle" | "maxRounds" | "maxLots">>) {
    try {
      setA((await saveAutonomy(repo, patch)).autonomy);
      setStatus(t("orch.autoSaved"), "success", 2000);
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    }
  }

  async function saveIntegration(mode: RepoIntegration) {
    try {
      setIntegration((await setRepoIntegration(repo, mode)).integration);
      setStatus(t("orch.autoSaved"), "success", 2000);
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    }
  }

  async function savePlanExport(on: boolean) {
    try {
      setPlanExportOn((await setPlanExport(repo, on)).enabled);
      setStatus(t("orch.autoSaved"), "success", 2000);
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    }
  }

  const level: AutonomyLevel | null = autonomyLevel(a);
  const levelHint = LEVELS.find(([id]) => id === level)?.[1] ?? "orch.levelCustomHint";
  // What the objective does to the level (ADR 0056, 0078): claimed or held by its budget stops all.
  const stopped = goals.some((g) => g.status === "claimed" || g.held);
  const over = stopped ? "goal.stopsLevel" : goals.some((g) => g.status === "active") ? "goal.overLevel" : null;

  return (
    <section id={AUTONOMY_SECTION} aria-label={t("orch.auto")} className="scroll-mt-4 rounded-xl border bg-card shadow-(--shadow-2) p-3.5 text-sm">
      <div className="flex flex-col gap-2.5">
        <div role="group" aria-label={t("orch.level")} className="grid grid-cols-3 gap-1 rounded-lg border border-border p-1">
          {LEVELS.map(([id]) => (
            <button
              key={id}
              type="button"
              aria-pressed={level === id}
              // Pressing the level already in force writes nothing: « Full » keeps its own lot count.
              onClick={() => level !== id && void save(LEVEL_PATCH[id])}
              className={cn("rounded-md px-2 py-1.5", level === id ? "bg-muted font-semibold" : "text-muted-foreground hover:bg-muted/50")}
            >
              {t(LEVEL_NAME[id])}
            </button>
          ))}
        </div>
        <p>{t(levelHint, { count: a.maxLots })}</p>
        {over && <p className="rounded-lg border border-status-blocked/45 p-2 text-xs font-medium">{t(over)}</p>}
        <p className="text-xs text-muted-foreground">{t("goal.frontier")}</p>
        <p className="text-xs text-muted-foreground">{t(a.stopOnRed ? "orch.guardRed" : "orch.guardNoRed")}</p>
        <LaunchPermission />
        <details className="rounded-lg border border-border px-2.5 py-2">
          <summary className="cursor-pointer">{t("orch.fine")}</summary>
          <div className="flex flex-col gap-2.5 pt-2.5">
            <div className="flex items-center justify-between gap-3">
              {/* Also bounds an objective's launches (ADR 0056), which do not need autonomy on — never disabled. */}
              <label htmlFor="auto-lots">{t("orch.lots")}</label>
              <NumberField id="auto-lots" value={a.maxLots} onSave={(maxLots) => save({ maxLots })} />
            </div>
            <p className="text-xs text-muted-foreground">{t("orch.lotsHint")}</p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="auto-chain">{t("orch.autoChain")}</label>
              <span className="flex items-center gap-2">
                <NumberField id="auto-chain" value={a.maxChain} disabled={a.maxChain === null} onSave={(maxChain) => save({ maxChain })} />
                <label className="flex items-center gap-1.5 text-xs">
                  <Switch
                    checked={a.maxChain === null}
                    onCheckedChange={(never) => void save({ maxChain: never ? null : 1 })}
                    aria-label={t("orch.autoUnlimited")}
                  />
                  {t("orch.autoUnlimited")}
                </label>
              </span>
            </div>
            <p className="text-xs text-muted-foreground">{t("orch.autoChainHint")}</p>
            <div className="flex items-center justify-between gap-3">
              <span className={a.enabled ? undefined : "opacity-50"}>{t("orch.autoIdle")}</span>
              <Switch
                checked={a.startWhenIdle}
                disabled={!a.enabled}
                onCheckedChange={(startWhenIdle) => void save({ startWhenIdle })}
                aria-label={t("orch.autoIdle")}
              />
            </div>
            <p className="text-xs text-muted-foreground">{t("orch.autoIdleHint")}</p>
            <div className="flex items-center justify-between gap-3">
              <span>{t("orch.autoRed")}</span>
              <Switch checked={a.stopOnRed} onCheckedChange={(stopOnRed) => void save({ stopOnRed })} aria-label={t("orch.autoRed")} />
            </div>
            <p className="text-xs text-muted-foreground">{t("orch.autoRedHint")}</p>
          </div>
        </details>
        {/* Not an autonomy bound: it holds on every run, autonomy on or off — hence never disabled. */}
        <div className="flex items-center justify-between gap-3">
          <label htmlFor="auto-rounds">{t("orch.rounds")}</label>
          <NumberField id="auto-rounds" value={a.maxRounds} max={15} onSave={(maxRounds) => save({ maxRounds })} />
        </div>
        <p className="text-xs text-muted-foreground">{t("orch.roundsHint")}</p>
        {integration && (
          <>
            <div className="flex items-center justify-between gap-3">
              <span>{t("orch.direct")}</span>
              <Switch
                checked={integration === "direct"}
                onCheckedChange={(on) => void saveIntegration(on ? "direct" : "pr")}
                aria-label={t("orch.direct")}
              />
            </div>
            <p className="text-xs text-muted-foreground">{t("orch.directHint")}</p>
          </>
        )}
        <MergePolicySettings repo={repo} />
        {planExport !== null && (
          <>
            <div className="flex items-center justify-between gap-3">
              <span>{t("orch.planExport")}</span>
              <Switch checked={planExport} onCheckedChange={(on) => void savePlanExport(on)} aria-label={t("orch.planExport")} />
            </div>
            <p className="text-xs text-muted-foreground">{t("orch.planExportHint")}</p>
          </>
        )}
        <RepoModelSettings repo={repo} />
        <KeptMcpSettings repo={repo} />
      </div>
    </section>
  );
}
