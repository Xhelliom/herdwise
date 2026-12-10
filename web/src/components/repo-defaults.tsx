import { useEffect, useState } from "react";
import { ChevronRight, ShieldCheck } from "lucide-react";

import { GateSheet } from "@/components/gate-sheet";
import { SettingsHeading } from "@/components/settings-heading";
import { SettingsLoading } from "@/components/settings-loading";
import { Card } from "@/components/ui/card";
import { useT } from "@/i18n";
import { boardErrorMessage, fetchRepos, repoName, setRepoFlow, type RepoChoice } from "@/lib/board";
import { flowName, type Flow } from "@/lib/flows";
import { setStatus } from "@/lib/status";

// Settings: each repo's gate (ADR 0020) and default flow (ADR 0032) on one row. The repos with a value
// come first; the rest — the new-card picker's list — folds away under "All repositories".
export function RepoDefaults({ flows }: { flows: Flow[] | null }) {
  const t = useT();
  const [repos, setRepos] = useState<RepoChoice[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    fetchRepos({}, ac.signal)
      .then((r) => setRepos(r.repos))
      .catch(() => {});
    return () => ac.abort();
  }, []);

  async function pickFlow(path: string, flowId: string) {
    try {
      await setRepoFlow(path, flowId || null);
      setRepos((rs) => rs?.map((r) => (r.path === path ? { ...r, flowId: flowId || undefined } : r)) ?? rs);
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    }
  }

  if (repos && repos.length === 0) return null;
  const set = repos?.filter((r) => r.gate || r.flowId) ?? [];
  const rest = repos?.filter((r) => !r.gate && !r.flowId) ?? [];
  const current = repos?.find((r) => r.path === editing);

  const row = (r: RepoChoice) => (
    <li key={r.path}>
      <button
        type="button"
        onClick={() => setEditing(r.path)}
        className="flex min-h-12 w-full items-center gap-2 px-4 py-2 text-left hover:bg-accent/50"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{repoName(r.path)}</span>
          <span className="block truncate font-mono text-xs text-muted-foreground">{r.gate ?? t("gate.none")}</span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </button>
      {flows && (
        <label className="flex items-center gap-3 px-4 pb-2 text-sm" title={t("flows.repo.hint")}>
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">{t("flows.repo.label")}</span>
          <select
            aria-label={`${t("flows.repo.label")} — ${repoName(r.path)}`}
            value={r.flowId ?? ""}
            onChange={(e) => void pickFlow(r.path, e.target.value)}
            className="h-10 min-w-0 max-w-[55%] rounded-lg border border-border bg-background px-2 text-sm"
          >
            <option value="">{t("flows.picker.none")}</option>
            {flows.map((f) => (
              <option key={f.id} value={f.id}>
                {flowName(f)}
              </option>
            ))}
          </select>
        </label>
      )}
    </li>
  );

  return (
    <>
      <SettingsHeading>{t("settings.agents.perRepo")}</SettingsHeading>
      {!repos ? (
        <SettingsLoading />
      ) : (
        <Card className="gap-0 py-0">
          <div className="flex items-start gap-3 p-4 pb-2">
            <ShieldCheck className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <div className="font-medium">{t("gate.control.title")}</div>
              <p className="text-sm text-muted-foreground">{t("gate.control.hint")}</p>
            </div>
          </div>
          {set.length > 0 && <ul className="divide-y">{set.map(row)}</ul>}
          {rest.length > 0 && (
            <details className="border-t">
              <summary className="flex min-h-12 cursor-pointer items-center px-4 text-sm font-medium hover:bg-accent/50">
                {t("settings.agents.allRepos", { count: rest.length })}
              </summary>
              <ul className="divide-y border-t">{rest.map(row)}</ul>
            </details>
          )}
          {editing && (
            <GateSheet
              open
              onClose={() => setEditing(null)}
              repoPath={editing}
              gate={current?.gate ?? null}
              onSaved={(gate) =>
                setRepos((rs) => rs?.map((r) => (r.path === editing ? { ...r, gate: gate ?? undefined } : r)) ?? rs)
              }
            />
          )}
        </Card>
      )}
    </>
  );
}
