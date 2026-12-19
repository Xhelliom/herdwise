import { useEffect, useState } from "react";
import { X } from "lucide-react";

import { MainBranchProtection } from "@/components/main-branch-protection";
import { MergeModeChoice } from "@/components/merge-mode-choice";
import { PromoteButton } from "@/components/promote-button";
import { useT } from "@/i18n";
import { boardErrorMessage, fetchMergePolicy, setMergePolicy, type MergePolicy } from "@/lib/board";
import { setStatus } from "@/lib/status";

// The project's « Fusion » block (ADR 0077): the work branch a new card starts from, and the branches
// the board never merges into, by any path.
// The operator's setting alone — the bridge refuses this write from an agent pane.
export function MergePolicySettings({ repo }: { repo: string }) {
  const t = useT();
  const [list, setList] = useState<string[] | null>(null);
  const [mode, setMode] = useState<MergePolicy["mergeMode"]>();
  const [armed, setArmed] = useState<NonNullable<MergePolicy["stillArmed"]>>([]);
  const [draft, setDraft] = useState("");
  const [work, setWork] = useState("");
  const [savedWork, setSavedWork] = useState("");

  useEffect(() => {
    const ac = new AbortController();
    setList(null);
    setArmed([]);
    fetchMergePolicy(repo, ac.signal)
      .then((r) => {
        setList(r.protectedBranches);
        setMode(r.mergeMode);
        setArmed(r.stillArmed ?? []);
        setWork(r.workBranch ?? "");
        setSavedWork(r.workBranch ?? "");
      })
      .catch(() => {});
    return () => ac.abort();
  }, [repo]);

  if (!list) return null;

  async function save(change: Partial<MergePolicy>) {
    try {
      const r = await setMergePolicy(repo, change);
      setList(r.protectedBranches);
      setMode(r.mergeMode);
      setArmed(r.stillArmed ?? []);
      if (change.workBranch !== undefined) {
        setWork(r.workBranch ?? "");
        setSavedWork(r.workBranch ?? "");
      }
      setStatus(t("orch.autoSaved"), "success", 2000);
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    }
  }

  const name = draft.trim();
  return (
    <div className="flex flex-col gap-1.5" role="group" aria-label={t("project.merge")}>
      <span className="font-medium">{t("project.merge")}</span>
      {mode && <MergeModeChoice mode={mode} onChange={(mergeMode) => void save({ mergeMode })} />}
      {armed.length > 0 && (
        <div role="alert" className="flex flex-col gap-1 text-xs text-destructive">
          <p>{t("project.mergeMode.stillArmed")}</p>
          <ul>
            {armed.map((pr) => (
              <li key={pr.url ?? pr.title}>
                {pr.url ? (
                  <a href={pr.url} target="_blank" rel="noreferrer" className="underline">
                    {pr.title}
                  </a>
                ) : (
                  pr.title
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save({ workBranch: work.trim() || null });
        }}
      >
        <input
          value={work}
          onChange={(e) => setWork(e.target.value)}
          aria-label={t("project.mergeWork")}
          placeholder={t("project.mergeWork")}
          className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-sm"
        />
        <button
          type="submit"
          disabled={work.trim() === savedWork}
          className="h-8 rounded-md border border-border px-2.5 text-xs transition-colors hover:bg-muted/60 disabled:pointer-events-none disabled:opacity-50"
        >
          {t("project.mergeWorkSave")}
        </button>
      </form>
      <p className="text-xs text-muted-foreground">{t("project.mergeWorkHint")}</p>
      <MainBranchProtection repo={repo} review={mode === "review"} onSaved={setList} />
      {list.length ? (
        <div className="flex flex-wrap gap-1.5">
          {list.map((b) => (
            <span key={b} className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-xs">
              {b}
              <button
                type="button"
                onClick={() => void save({ protectedBranches: list.filter((x) => x !== b) })}
                aria-label={t("project.mergeUnprotect", { branch: b })}
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{t("project.mergeNone")}</p>
      )}
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name && !list.includes(name)) void save({ protectedBranches: [...list, name] }).then(() => setDraft(""));
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-label={t("project.mergeBranch")}
          placeholder={t("project.mergeBranch")}
          className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-sm"
        />
        <button
          type="submit"
          disabled={!name}
          className="h-8 rounded-md border border-border px-2.5 text-xs transition-colors hover:bg-muted/60 disabled:pointer-events-none disabled:opacity-50"
        >
          {t("project.mergeProtect")}
        </button>
      </form>
      <p className="text-xs text-muted-foreground">{t("project.mergeHint")}</p>
      {/* Keyed: a saved branch changes whether there is anywhere to send. */}
      <PromoteButton key={`${savedWork}|${list.join()}`} repo={repo} />
    </div>
  );
}
