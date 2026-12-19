import { useEffect, useState } from "react";

import { useT } from "@/i18n";
import { boardErrorMessage, fetchMainBranch, setMainBranch, type MainBranch } from "@/lib/board";
import { setStatus } from "@/lib/status";

/** The share screen sits on the same page as the box: it says when activating has ticked it. */
export const MAIN_BRANCH_CHANGED = "herdwise:main-branch";

/** The box, its sentence in both states, and the warning when GitHub itself lets anyone push there. */
export function MainBranchCheck({ info, checked, disabled, review, onChange }: { info: MainBranch; checked: boolean; /** The repo merges after review (ADR 0084). */ review?: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  const t = useT();
  const name = info.main ?? t("project.mainUnknownName");
  return (
    <div className="flex flex-col gap-1">
      <label className="flex min-h-10 items-center gap-2 font-medium">
        <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <span>{t("project.mainProtect", { branch: name })}</span>
      </label>
      <p className="text-xs text-muted-foreground">
        {!info.main
          ? t(checked ? "project.mainUnreadOn" : "project.mainUnreadOff")
          : t(checked ? "project.mainOn" : review ? "project.mainOffReview" : "project.mainOff", { branch: info.main })}
      </p>
      {info.main && info.githubProtected === false && (
        <p className="rounded-sm border border-status-blocked/40 bg-status-blocked/10 p-2 text-xs">{t("project.mainOpen", { branch: info.main })}</p>
      )}
    </div>
  );
}

// ADR 0083. The operator's setting alone — the bridge refuses this write from an agent pane.
export function MainBranchProtection({ repo, review, onSaved }: { repo: string; review?: boolean; onSaved: (protectedBranches: string[]) => void }) {
  const t = useT();
  const [info, setInfo] = useState<MainBranch | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const ac = new AbortController();
    setInfo(null);
    const read = () =>
      void fetchMainBranch(repo, ac.signal)
        .then(setInfo)
        .catch(() => {});
    read();
    window.addEventListener(MAIN_BRANCH_CHANGED, read);
    return () => {
      window.removeEventListener(MAIN_BRANCH_CHANGED, read);
      ac.abort();
    };
  }, [repo]);

  if (!info) return null;

  async function save(protect: boolean) {
    setBusy(true);
    try {
      const r = await setMainBranch(repo, protect);
      setInfo(r);
      onSaved(r.protectedBranches);
      setStatus(t("orch.autoSaved"), "success", 2000);
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    } finally {
      setBusy(false);
    }
  }

  return <MainBranchCheck info={info} checked={info.protect} review={review} disabled={busy} onChange={(on) => void save(on)} />;
}
