import { useEffect, useState } from "react";
import { Link } from "react-router";

import { Panel } from "@/components/card-panel";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { boardErrorMessage, cardPath, fetchReviewers, requestReview, type Reviewers } from "@/lib/board";
import { setStatus } from "@/lib/status";

/** Who can be asked on a repo; null until read, or when the bridge could not say. */
export function useReviewers(repo: string | null, version = 0): Reviewers | null {
  const [data, setData] = useState<Reviewers | null>(null);
  useEffect(() => {
    setData(null);
    if (!repo) return;
    const ac = new AbortController();
    fetchReviewers(repo, ac.signal)
      .then(setData)
      .catch(() => {});
    return () => ac.abort();
  }, [repo, version]);
  return data;
}

/** "" is « any other member ». */
export function ReviewerSelect({ members, value, onChange }: { members: Reviewers["members"]; value: string; onChange: (v: string) => void }) {
  const t = useT();
  return (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span className="shrink-0 text-muted-foreground">{t("pr.reviewer.label")}</span>
      <select
        aria-label={t("pr.reviewer.label")}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-11 min-w-0 flex-1 rounded-lg border border-border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <option value="">{t("pr.reviewer.any")}</option>
        {members.map((m) => (
          <option key={m.email} value={m.email}>
            {m.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The request after a launch: its failure is said, and never undoes the launch. */
export async function askAfterLaunch(repo: string, cardIds: string[], reviewer: string): Promise<void> {
  try {
    await requestReview(repo, cardIds, reviewer || null);
  } catch (e) {
    setStatus(boardErrorMessage(e), "error", null);
  }
}

/** On an open PR's screen, for a project in review mode: what was asked, and asking. */
export function ReviewRequest({ repo, cardId }: { repo: string; cardId: string }) {
  const t = useT();
  const [version, setVersion] = useState(0);
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const data = useReviewers(repo, version);
  if (!data?.review) return null;
  const standing = data.pending.find((p) => p.cardId === cardId);

  async function ask() {
    setBusy(true);
    try {
      const { github } = await requestReview(repo, [cardId], to || null);
      setStatus(t(github === "failed" ? "pr.reviewer.failed" : "pr.reviewer.asked"), github === "failed" ? "error" : "success");
      setVersion((v) => v + 1);
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title={t("pr.reviewer.title")}>
      <div className="flex flex-col gap-2">
        {standing && (
          <p className="text-sm font-medium">
            {standing.forMe
              ? t("pr.reviewer.forYou", { who: standing.by ?? "?" })
              : standing.to
                ? t("pr.reviewer.waiting", { who: standing.to })
                : t("pr.reviewer.waitingAny")}
          </p>
        )}
        {!standing?.forMe && (
          <>
            <ReviewerSelect members={data.members} value={to} onChange={setTo} />
            <Button variant="outline" className="h-11 w-full" disabled={busy} onClick={() => void ask()}>
              {t("pr.reviewer.ask")}
            </Button>
          </>
        )}
      </div>
    </Panel>
  );
}

/** The project's reviews this pair is asked for; nothing when there is none. */
export function ReviewsAsked({ repo }: { repo: string }) {
  const t = useT();
  const mine = useReviewers(repo)?.pending.filter((p) => p.forMe) ?? [];
  if (!mine.length) return null;
  return (
    <Panel title={t("pr.reviewer.mine")} count={mine.length}>
      <ul className="flex flex-col gap-1.5">
        {mine.map((p) => {
          const number = /\/pull\/(\d+)/.exec(p.url)?.[1];
          return (
            <li key={p.cardId}>
              <Link
                to={number ? `/board/prs/${number}?repo=${encodeURIComponent(repo)}` : cardPath(p.cardId)}
                className="flex min-h-11 flex-col justify-center rounded-lg border px-3 py-1.5 text-sm"
              >
                <span className="truncate font-medium">{p.title}</span>
                <span className="text-xs text-muted-foreground">{t("pr.reviewer.forYou", { who: p.by ?? "?" })}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
