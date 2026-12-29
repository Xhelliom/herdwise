import { useEffect, useState } from "react";
import { ChevronRight, ShieldCheck } from "lucide-react";

import { NumberField } from "@/components/autonomy-settings";
import { GateSheet } from "@/components/gate-sheet";
import { MergePolicySettings } from "@/components/merge-policy-settings";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/i18n";
import { ApiError } from "@/lib/api";
import {
  boardErrorMessage,
  fetchAutonomy,
  fetchPlanExport,
  fetchRepoIntegration,
  fetchRepos,
  saveAutonomy,
  setPlanExport,
  setRepoIntegration,
  type RepoIntegration,
} from "@/lib/board";
import { setStatus } from "@/lib/status";

// « Relecture et fusion » of the project's settings: what a card goes through before it lands.
export function ProjectReviewSettings({ repo }: { repo: string }) {
  const t = useT();
  const [rounds, setRounds] = useState<number | null>(null);
  const [integration, setIntegration] = useState<RepoIntegration | null>(null);
  const [planExport, setPlanExportOn] = useState<boolean | null>(null);
  const [planApart, setPlanApart] = useState(false);
  // Turning it on would publish the plan: what the bridge saw of the code's repository.
  const [planAsk, setPlanAsk] = useState<"public" | "unknown" | null>(null);
  const [gate, setGate] = useState<string | null>(null);
  const [gating, setGating] = useState(false);
  useEffect(() => {
    const ac = new AbortController();
    setRounds(null);
    setIntegration(null);
    setPlanExportOn(null);
    setPlanApart(false);
    setPlanAsk(null);
    setGate(null);
    fetchAutonomy(repo, ac.signal)
      .then((r) => setRounds(r.autonomy.maxRounds))
      .catch(() => {});
    fetchRepoIntegration(repo, ac.signal)
      .then((r) => setIntegration(r.integration))
      .catch(() => {});
    fetchPlanExport(repo, ac.signal)
      .then((r) => {
        setPlanExportOn(r.enabled);
        setPlanApart(r.apart === true);
      })
      .catch(() => {});
    fetchRepos({}, ac.signal)
      .then((r) => setGate(r.repos.find((x) => x.path === repo)?.gate ?? null))
      .catch(() => {});
    return () => ac.abort();
  }, [repo]);

  async function save(write: () => Promise<void>) {
    try {
      await write();
      setStatus(t("orch.autoSaved"), "success", 2000);
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    }
  }

  const exportPlan = (on: boolean, acceptPublic?: boolean) =>
    save(async () => {
      try {
        setPlanExportOn((await setPlanExport(repo, on, acceptPublic)).enabled);
        setPlanAsk(null);
      } catch (e) {
        if (e instanceof ApiError && (e.kind === "public" || e.kind === "unknown")) return setPlanAsk(e.kind);
        throw e;
      }
    });

  const planFile = (format: "md" | "steps") => `/api/roadmap?repo=${encodeURIComponent(repo)}&format=${format}`;

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border bg-card shadow-(--shadow-2) p-3.5 text-sm">
      {/* Not an autonomy bound: it holds on every run, autonomy on or off — hence never disabled. */}
      {rounds !== null && (
        <>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="auto-rounds">{t("orch.rounds")}</label>
            <NumberField
              id="auto-rounds"
              value={rounds}
              max={15}
              onSave={(maxRounds) => save(async () => setRounds((await saveAutonomy(repo, { maxRounds })).autonomy.maxRounds))}
            />
          </div>
          <p className="text-xs text-muted-foreground">{t("orch.roundsHint")}</p>
        </>
      )}
      <button
        type="button"
        onClick={() => setGating(true)}
        className="flex min-h-12 w-full items-center gap-2 rounded-lg border border-border px-2.5 py-2 text-left hover:bg-accent/50"
      >
        <ShieldCheck className="size-5 shrink-0 text-muted-foreground" />
        <span className="shrink-0 font-medium">{t("project.gate")}</span>
        <span className="min-w-0 flex-1 truncate text-right font-mono text-xs">{gate ?? t("gate.none")}</span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </button>
      {gating && <GateSheet open onClose={() => setGating(false)} repoPath={repo} gate={gate} onSaved={setGate} />}
      {integration && (
        <>
          <div className="flex items-center justify-between gap-3">
            <span>{t("orch.direct")}</span>
            <Switch
              checked={integration === "direct"}
              onCheckedChange={(on) => void save(async () => setIntegration((await setRepoIntegration(repo, on ? "direct" : "pr")).integration))}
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
            <Switch
              checked={planExport}
              onCheckedChange={(on) => void exportPlan(on)}
              aria-label={t("orch.planExport")}
            />
          </div>
          <p className="text-xs text-muted-foreground">{t("orch.planExportHint")}</p>
          {planApart && (
            <p className="text-xs text-muted-foreground">
              {t("orch.planApart")}{" "}
              <a href={planFile("md")} download="roadmap.md" className="underline underline-offset-4">
                {t("orch.planDownloadRoadmap")}
              </a>
              {" · "}
              <a href={planFile("steps")} download="etapes.md" className="underline underline-offset-4">
                {t("orch.planDownloadSteps")}
              </a>
            </p>
          )}
          {planAsk && (
            <div role="alertdialog" aria-label={t("orch.planExport")} className="flex flex-col gap-2 rounded-xl border border-status-blocked/40 bg-status-blocked/10 p-3 text-xs">
              <p>{t(planAsk === "public" ? "orch.planAskPublic" : "orch.planAskUnknown")}</p>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setPlanAsk(null)} className="rounded-sm border px-3 py-1.5">
                  {t("orch.planAskCancel")}
                </button>
                <button type="button" onClick={() => void exportPlan(true, true)} className="rounded-sm bg-primary px-3 py-1.5 text-primary-foreground">
                  {t("orch.planAskConfirm")}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
