import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";

import { JoinProject } from "@/components/join-project";
import { Button } from "@/components/ui/button";
import { BottomSheet } from "@/components/ui/sheet";
import { useT } from "@/i18n";
import { boardErrorMessage, fetchRepos, projectPath, repoName, saveRepoScope, type RepoChoice } from "@/lib/board";
import { fetchJoin, JOIN_SEEN, type JoinJob } from "@/lib/join";
import { setRepoListed } from "@/lib/listed-repos";
import { setStatus } from "@/lib/status";

// "Ajouter un projet": a repo the bridge knows (herd, scan) or an absolute path typed by hand goes into
// the project lists (`repo_pref.listed`) and its project page opens. « Join a project » (ADR 0093) lives here too. The list is fetched on opening —
// `/api/repos` shells out, so never on the poll.
export function AddProjectSheet({ open, onClose, exclude }: { open: boolean; onClose: () => void; exclude: readonly string[] }) {
  const t = useT();
  const navigate = useNavigate();
  const [repos, setRepos] = useState<RepoChoice[]>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // `null`: the add screen. Otherwise « Join », on the job it found.
  const [join, setJoin] = useState<{ job: JoinJob | null } | null>(null);
  // The join left aside: « Join a project » goes back to it.
  const [aside, setAside] = useState<JoinJob | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setError(null);
    setJoin(null);
    setAside(null);
    const ac = new AbortController();
    fetchRepos({}, ac.signal).then((r) => setRepos(r.repos), () => {});
    // A join under way, or one that ended unseen, is what you come back for.
    fetchJoin(ac.signal).then(
      (job) => {
        if (!job) return;
        const seen = job.state !== "running" && localStorage.getItem(JOIN_SEEN) === job.path;
        if (!seen) setJoin({ job });
        else if (job.state === "failed") setAside(job);
      },
      () => {},
    );
    return () => ac.abort();
  }, [open]);

  async function add(path: string) {
    setBusy(true);
    setError(null);
    try {
      await setRepoListed(path, true);
      saveRepoScope(path);
      onClose();
      void navigate(projectPath(path));
    } catch (e) {
      setError(boardErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const joined = useCallback(
    (path: string) => {
      localStorage.setItem(JOIN_SEEN, path);
      void setRepoListed(path, true).catch(() => {}); // already listed by the join: this refreshes the lists here
      saveRepoScope(path);
      onClose();
      void navigate(projectPath(path));
      setStatus(t("project.join.done", { name: repoName(path) }), "success", 4000);
    },
    [navigate, onClose, t],
  );

  function leaveJoin(job: JoinJob | null) {
    if (job && job.state !== "running") localStorage.setItem(JOIN_SEEN, job.path);
    setAside(job?.state === "done" ? null : job);
    setJoin(null);
  }

  const q = query.trim().toLowerCase();
  const offered = repos.filter((r) => !r.listed && !exclude.includes(r.path) && (!q || r.path.toLowerCase().includes(q)));
  const typedPath = query.trim().startsWith("/") ? query.trim() : null;

  return (
    <BottomSheet open={open} onClose={onClose} title={t(join ? "project.join.title" : "project.add.title")}>
      {join ? (
        <JoinProject initial={join.job} onDone={joined} onBack={leaveJoin} />
      ) : (
      <div className="flex flex-col gap-3">
        <Button variant="outline" onClick={() => setJoin({ job: aside })}>
          {t("project.join.title")}
        </Button>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("project.add.placeholder")}
          aria-label={t("project.add.placeholder")}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="h-10 rounded-lg border border-border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        />
        {typedPath && !offered.some((r) => r.path === typedPath) && (
          <Button variant="brand" disabled={busy} onClick={() => void add(typedPath)}>
            {t("project.add.path", { path: typedPath })}
          </Button>
        )}
        <ul className="flex flex-col gap-0.5">
          {offered.map((r) => (
            <li key={r.path}>
              <button
                type="button"
                disabled={busy}
                onClick={() => void add(r.path)}
                className="flex w-full flex-col rounded-lg px-2.5 py-2 text-left hover:bg-muted/60"
              >
                <span className="text-sm font-semibold">{r.name}</span>
                <span className="truncate text-xs text-muted-foreground">{r.path}</span>
              </button>
            </li>
          ))}
        </ul>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      )}
    </BottomSheet>
  );
}
