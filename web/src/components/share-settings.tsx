import { useEffect, useState } from "react";

import { BoardRepoChoice } from "@/components/board-repo-choice";
import { MAIN_BRANCH_CHANGED, MainBranchCheck } from "@/components/main-branch-protection";
import { useT } from "@/i18n";
import { Switch } from "@/components/ui/switch";
import { boardErrorMessage, fetchMainBranch, fetchRepoShare, resendJournal, setRepoShare, type HistoryChoice, type MainBranch, type RepoShare } from "@/lib/board";
import { ApiError } from "@/lib/api";
import { setStatus } from "@/lib/status";

// Sharing a repo's board over git (ADR 0048 §1, §6). Off by default; turning it on or off is the
// operator's gesture — the bridge refuses it to an agent pane — and what it costs is said BEFORE the
// confirm: a backup, a merge with a board already on the remote, edits lost on a re-activation, the
// changes that will not go. The remote branch is only signalled here, never acted on.
export function ShareSettings({ repo }: { repo: string }) {
  const t = useT();
  const [info, setInfo] = useState<RepoShare | null>(null);
  // The remote the operator picked; the one shown is what the bridge answered for it (`info.remote`).
  const [picked, setPicked] = useState<string | undefined>();
  const [asking, setAsking] = useState<"on" | "off" | null>(null);
  // Public code, or maybe: where the board goes is asked before the confirm (ADR 0096).
  const [placed, setPlaced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [accepted, setAccepted] = useState(false);
  // Another remote than before (ADR 0092): what goes, with nothing ticked beforehand.
  const [history, setHistory] = useState<HistoryChoice | null>(null);
  // The box shown with the activation (ADR 0083): ticked unless the operator once unticked it.
  const [main, setMain] = useState<MainBranch | null>(null);
  const [protect, setProtect] = useState<boolean | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    fetchRepoShare(repo, picked, ac.signal)
      .then(setInfo)
      .catch(() => {});
    return () => ac.abort();
  }, [repo, picked]);

  useEffect(() => {
    setAccepted(false);
    setHistory(null);
    setPlaced(false);
    if (asking !== "on") return;
    const ac = new AbortController();
    setMain(null);
    setProtect(null);
    fetchMainBranch(repo, ac.signal)
      .then(setMain)
      .catch(() => {});
    return () => ac.abort();
  }, [repo, asking]);

  if (!info) return null;
  const shared = info.share !== null;
  const remote = info.remote;
  const isPublic = info.visibility === "public";
  const moves = info.moves === true;
  const onCode = remote === (info.remotes.includes("origin") ? "origin" : info.remotes[0]);
  const choosing = asking === "on" && !placed && onCode && (isPublic || info.visibility === "unknown");

  /** The confirm then speaks of `to`: its answer is waited for, or it would still name the code's remote. */
  async function shareOn(to: string) {
    setInfo(await fetchRepoShare(repo, to));
    setPicked(to);
    setPlaced(true);
  }

  async function apply() {
    setBusy(true);
    try {
      // Unanswered box: nothing is sent, and the bridge applies its own default.
      await setRepoShare(
        repo,
        asking === "on" ? remote : null,
        asking === "on" && main ? (protect ?? main.choice ?? true) : undefined,
        asking === "on" && isPublic ? accepted : undefined,
        asking === "on" && moves ? (history ?? undefined) : undefined,
      );
      window.dispatchEvent(new Event(MAIN_BRANCH_CHANGED));
      setStatus(asking === "on" ? t("project.share.done", { remote: remote ?? "" }) : t("project.share.stopped"), "success", 2500);
      setInfo(await fetchRepoShare(repo, picked));
    } catch (e) {
      const why = boardErrorMessage(e);
      const backup = e instanceof ApiError && e.kind === "backup";
      setStatus(backup ? t("project.share.backupFailed", { reason: why.replace("The backup failed, nothing was shared: ", "") }) : why, "error", null);
    } finally {
      setBusy(false);
      setAsking(null);
    }
  }

  async function resend() {
    setBusy(true);
    try {
      const r = await resendJournal(repo);
      setStatus(t("project.share.resent", { count: r.lines }), "success", 2500);
      setInfo(await fetchRepoShare(repo, picked));
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    } finally {
      setBusy(false);
    }
  }

  const sync = info.sync;
  const state = !sync
    ? null
    : sync.foreign
      ? t("project.share.foreign")
      : sync.gone
      ? `${t("project.share.gone")} · ${t("project.share.unsent", { count: sync.unsent })}`
      : sync.rewritten
      ? t("project.share.rewritten")
      : sync.readOnly
      ? t("project.share.readOnly", { reason: sync.readOnly })
      : sync.offline
        ? `${t("project.share.offline")} · ${t("project.share.unsent", { count: sync.unsent })}`
        : sync.unsent > 0
          ? t("project.share.unsent", { count: sync.unsent })
          : t("project.share.upToDate");

  return (
    <section aria-label={t("project.share.fold")} className="rounded-xl border bg-card shadow-(--shadow-2) p-3.5 text-sm">
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-3">
          <span className={info.remotes.length === 0 ? "opacity-50" : undefined}>{t("project.share.on")}</span>
          <Switch
            checked={shared}
            disabled={busy || asking !== null || (!shared && !remote)}
            onCheckedChange={(on) => setAsking(on ? "on" : "off")}
            aria-label={t("project.share.on")}
          />
        </div>
        {info.remotes.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("project.share.noRemote")}</p>
        ) : (
          <p className="text-xs text-muted-foreground">{t("project.share.hint", { remote: info.share ?? remote ?? "" })}</p>
        )}
        {!shared && info.remotes.length > 1 && (
          <label className="flex items-center justify-between gap-3">
            <span>{t("project.share.remote")}</span>
            <select
              value={remote ?? ""}
              disabled={asking !== null}
              onChange={(e) => setPicked(e.target.value)}
              className="h-8 rounded-md border border-border bg-background px-2 text-sm"
            >
              {info.remotes.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
        )}
        {isPublic && (shared || asking === "on") && (
          <div className="flex flex-col gap-1 rounded-sm border border-status-blocked/60 bg-status-blocked/10 p-2 text-xs">
            <p className="font-medium">{t("project.share.public", { remote: remote ?? "" })}</p>
            <p>{t("project.share.publicOther")}</p>
          </div>
        )}
        {info.visibility === "unknown" && <p className="text-xs">{t("project.share.unknown", { remote: remote ?? "" })}</p>}
        {!shared && info.branch && <p className="text-xs">{t("project.share.branch", { remote: remote ?? "" })}</p>}
        {state && <p role="status" className="text-xs">{state}</p>}
        {!!sync?.skipped && <p className="text-xs">{t("project.share.skipped", { count: sync.skipped })}</p>}
        {sync?.outdated && <p className="rounded-sm border border-status-blocked/40 bg-status-blocked/10 p-2 text-xs">{t("project.share.outdated")}</p>}
        {shared && (
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">{t("project.share.resendHint")}</p>
            <button
              type="button"
              disabled={busy || asking !== null}
              onClick={() => void resend()}
              className={`shrink-0 rounded-sm border px-3 py-1.5 text-xs ${sync?.rewritten ? "border-status-blocked/60 bg-status-blocked/10" : ""}`}
            >
              {t("project.share.resend")}
            </button>
          </div>
        )}
        {info.identity && (shared || asking === "on") && (
          <p className="text-xs text-muted-foreground">{t("project.share.identity", { identity: info.identity })}</p>
        )}
        {asking && (
          <div role="alertdialog" aria-label={t("project.share.on")} className="flex flex-col gap-2 rounded-xl border border-status-blocked/40 bg-status-blocked/10 p-3 text-xs">
            {choosing ? (
              <BoardRepoChoice repo={repo} codeRemote={remote ?? ""} onRemote={shareOn} onCode={() => setPlaced(true)} onCancel={() => setAsking(null)} />
            ) : asking === "on" ? (
              <>
                {!moves && <p>{t("project.share.askWhat")}</p>}
                <p>{t("project.share.askOn")}</p>
                {info.branch && <p>{moves ? t("project.share.moveMerge", { remote: remote ?? "" }) : t("project.share.askMerge")}</p>}
                {moves && (
                  <fieldset disabled={busy} className="flex flex-col gap-2">
                    <legend className="mb-2 font-medium">{t("project.share.moveAsk", { remote: remote ?? "" })}</legend>
                    {(["now", "all"] as const).map((v) => (
                      <label key={v} className="flex items-start gap-2">
                        <input type="radio" name="share-history" checked={history === v} onChange={() => setHistory(v)} />
                        <span>
                          <span className="font-medium">{t(v === "now" ? "project.share.moveNow" : "project.share.moveAll")}</span>
                          <br />
                          {t(v === "now" ? "project.share.moveNowHint" : "project.share.moveAllHint")}
                        </span>
                      </label>
                    ))}
                    <p>{t("project.share.moveWhat")}</p>
                    <p>{t("project.share.moveKept")}</p>
                  </fieldset>
                )}
                {info.wasShared && (!moves || history === "all" || info.branch) && <p className="font-medium">{t("project.share.askReactivate")}</p>}
                {main && <MainBranchCheck info={main} checked={protect ?? main.choice ?? true} disabled={busy} onChange={setProtect} />}
                {isPublic && (
                  <label className="flex items-start gap-2 font-medium">
                    <input type="checkbox" checked={accepted} disabled={busy} onChange={(e) => setAccepted(e.target.checked)} />
                    <span>{t("project.share.acceptPublic")}</span>
                  </label>
                )}
              </>
            ) : (
              <>
                <p className="font-medium">{t("project.share.askOff", { count: sync?.unsent ?? 0 })}</p>
                <p>{t("project.share.askOffBranch")}</p>
              </>
            )}
            {!choosing && (
              <div className="flex justify-end gap-2">
                <button type="button" disabled={busy} onClick={() => setAsking(null)} className="rounded-sm border px-3 py-1.5">
                  {t("project.share.cancel")}
                </button>
                <button
                  type="button"
                  disabled={busy || (asking === "on" && ((isPublic && !accepted) || (moves && !history)))}
                  onClick={() => void apply()}
                  className="rounded-sm bg-primary px-3 py-1.5 text-primary-foreground disabled:opacity-50"
                >
                  {t("project.share.confirm")}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
