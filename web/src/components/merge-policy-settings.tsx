import { useEffect, useState } from "react";
import { X } from "lucide-react";

import { useT } from "@/i18n";
import { boardErrorMessage, fetchMergePolicy, setMergePolicy } from "@/lib/board";
import { setStatus } from "@/lib/status";

// The project's « Fusion » block (ADR 0077): the branches the board never merges into, by any path.
// The operator's setting alone — the bridge refuses this write from an agent pane.
export function MergePolicySettings({ repo }: { repo: string }) {
  const t = useT();
  const [list, setList] = useState<string[] | null>(null);
  const [draft, setDraft] = useState("");

  useEffect(() => {
    const ac = new AbortController();
    setList(null);
    fetchMergePolicy(repo, ac.signal)
      .then((r) => setList(r.protectedBranches))
      .catch(() => {});
    return () => ac.abort();
  }, [repo]);

  if (!list) return null;

  async function save(next: string[]) {
    try {
      setList((await setMergePolicy(repo, next)).protectedBranches);
      setStatus(t("orch.autoSaved"), "success", 2000);
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    }
  }

  const name = draft.trim();
  return (
    <div className="flex flex-col gap-1.5" role="group" aria-label={t("project.merge")}>
      <span className="font-medium">{t("project.merge")}</span>
      {list.length ? (
        <div className="flex flex-wrap gap-1.5">
          {list.map((b) => (
            <span key={b} className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-xs">
              {b}
              <button
                type="button"
                onClick={() => void save(list.filter((x) => x !== b))}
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
          if (name && !list.includes(name)) void save([...list, name]).then(() => setDraft(""));
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-label={t("project.mergeBranch")}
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
    </div>
  );
}
