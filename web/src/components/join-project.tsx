import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Circle, Loader2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useCopy } from "@/hooks/use-copy";
import { useT, type MessageKey } from "@/i18n";
import { ApiError } from "@/lib/api";
import { boardErrorMessage, repoName, type HistoryChoice } from "@/lib/board";
import { acceptJoin, checkJoin, fetchJoin, JOIN_SEEN, type Access, type JoinJob, type JoinPreview, type JoinRequest } from "@/lib/join";
import { addTickPull } from "@/lib/tick";

// « Rejoindre un projet » (ADR 0093): paste, look, accept, follow. Nothing is written before « Accept »;
// the job runs in the bridge, so closing the sheet stops nothing.

const FIELD = "w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50";
const BOX = "flex flex-col gap-2 rounded-xl border border-status-blocked/40 bg-status-blocked/10 p-3";

/** The causes the app words itself; any other shows the bridge's own sentence. */
const WHY: Record<string, MessageKey> = {
  refused: "project.join.why.refused",
  offline: "project.join.why.offline",
  timeout: "project.join.why.timeout",
  "host-key": "project.join.why.hostKey",
  "folder-taken": "project.join.why.folderTaken",
  "folder-unconfirmed": "project.join.why.folderUnconfirmed",
  "no-board": "project.join.why.noBoard",
};

function useWhy() {
  const t = useT();
  return (kind: string | undefined, fallback: string | undefined) => (kind && WHY[kind] ? t(WHY[kind]) : (fallback ?? ""));
}

/** Focus lands on each screen's heading, so a keyboard and a screen reader follow. */
function Heading({ children }: { children: ReactNode }) {
  const focus = useCallback((el: HTMLHeadingElement | null) => el?.focus(), []);
  return (
    <h3 ref={focus} tabIndex={-1} className="font-semibold outline-none">
      {children}
    </h3>
  );
}

function AskAccess({ address }: { address: string }) {
  const t = useT();
  const { canCopy, copied, copy } = useCopy();
  const message = t("project.join.ask.message", { address });
  return (
    <div className="flex flex-col gap-2">
      <p>{t("project.join.ask.what")}</p>
      <p className="select-all break-words rounded-lg border bg-background p-2 text-xs">{message}</p>
      <Button size="sm" variant="outline" disabled={!canCopy} onClick={() => void copy(message)}>
        {copied ? t("project.join.ask.copied") : t("project.join.ask.copy")}
      </Button>
    </div>
  );
}

function Side({ label, address, access, note }: { label: string; address: string; access: Access; note?: string }) {
  const t = useT();
  const why = useWhy();
  return (
    <div className="flex flex-col gap-0.5 rounded-xl border bg-card p-3">
      <span className={access.state === "yes" ? "font-medium" : "font-medium text-destructive"}>{`${label} : ${t(`project.join.access.${access.state}`)}`}</span>
      <span className="break-all font-mono text-xs">{address}</span>
      {access.state !== "yes" && <span className="text-xs">{why(access.kind, access.reason)}</span>}
      {note && <span className="text-xs">{note}</span>}
    </div>
  );
}

export function JoinProject({
  initial,
  onDone,
  onBack,
}: {
  initial: JoinJob | null;
  onDone: (path: string) => void;
  /** To the add screen, with the last job shown here. */
  onBack: (job: JoinJob | null) => void;
}) {
  const t = useT();
  const why = useWhy();
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<JoinPreview | null>(null);
  const [job, setJob] = useState<JoinJob | null>(initial);
  const [path, setPath] = useState("");
  const [history, setHistory] = useState<HistoryChoice | null>(null);
  const [acceptPublic, setAcceptPublic] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set by a refusal of a folder outside the known places: the same choice, confirmed.
  const [outside, setOutside] = useState<JoinRequest | null>(null);
  // Only a job seen running opens its project by itself; one found finished waits for the button.
  const watched = useRef(initial?.state === "running");

  const last = useRef(initial);
  if (job) last.current = job;
  const toAdd = (
    <Button variant="ghost" disabled={busy} onClick={() => onBack(last.current)}>
      {t("project.join.toAdd")}
    </Button>
  );

  const running = job?.state === "running";
  useEffect(() => {
    if (!running) return;
    return addTickPull(async () => {
      const next = await fetchJoin();
      // `null`: the bridge restarted and forgot the job — the screen before it, which accepts again.
      return () => setJob(next);
    });
  }, [running]);
  useEffect(() => {
    if (job?.state === "done" && watched.current) onDone(job.path);
  }, [job, onDone]);

  async function guard(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setOutside(null);
    try {
      await fn();
    } catch (e) {
      setError(why(e instanceof ApiError ? e.kind : undefined, boardErrorMessage(e)));
    } finally {
      setBusy(false);
    }
  }

  const check = (invitation: string) =>
    guard(async () => {
      const seen = await checkJoin(invitation);
      setText(invitation);
      setPreview(seen);
      setPath(seen.folder?.path ?? "");
      setHistory(null);
      setAcceptPublic(false);
      setJob(null);
    });

  const accept = (request: JoinRequest) =>
    guard(async () => {
      try {
        const next = await acceptJoin(request);
        localStorage.removeItem(JOIN_SEEN); // a new attempt: its end is news again
        watched.current = true;
        setJob(next);
      } catch (e) {
        if (e instanceof ApiError && e.kind === "folder-unconfirmed") setOutside({ ...request, confirmFolder: true });
        // Another device got there first: show its job.
        if (e instanceof ApiError && e.kind === "busy") {
          watched.current = true;
          return setJob(await fetchJoin());
        }
        throw e;
      }
    });

  const alert = error && (
    <p role="alert" className="text-destructive">
      {error}
    </p>
  );

  if (job) {
    const name = repoName(job.path);
    return (
      <div className="flex flex-col gap-3 text-sm">
        <Heading>{t(`project.join.state.${job.state}`, { name })}</Heading>
        <ul className="flex flex-col gap-2" aria-live="polite">
          {job.steps.map((s) => (
            <li key={s.id} className="flex items-start gap-2">
              {s.state === "done" ? (
                <Check className="mt-0.5 size-4 text-status-done" aria-hidden />
              ) : s.state === "running" ? (
                <Loader2 className="mt-0.5 size-4 animate-spin" aria-hidden />
              ) : s.state === "failed" ? (
                <X className="mt-0.5 size-4 text-destructive" aria-hidden />
              ) : (
                <Circle className="mt-0.5 size-4 text-muted-foreground" aria-hidden />
              )}
              <span className="flex min-w-0 flex-col">
                <span>{t(`project.join.step.${s.id}`)}</span>
                <span className="sr-only">{t(`project.join.stepState.${s.state}`)}</span>
                {s.state === "failed" && <span className="text-destructive">{why(s.kind, s.reason)}</span>}
                {s.state === "done" && s.kind === "not-sent" && <span className="text-xs">{t("project.join.notSent", { reason: s.reason ?? "" })}</span>}
              </span>
            </li>
          ))}
        </ul>
        {running && <p className="text-xs text-muted-foreground">{t("project.join.canClose")}</p>}
        {alert}
        {outside && (
          <Button variant="outline" disabled={busy} onClick={() => void accept(outside)}>
            {t("project.join.useFolder")}
          </Button>
        )}
        {job.state === "failed" && (
          <>
            <Button variant="brand" disabled={busy} onClick={() => void accept(job.request)}>
              {t("project.join.retry")}
            </Button>
            {job.steps.some((s) => s.kind === "no-board") && (
              <Button variant="outline" disabled={busy} onClick={() => void accept({ ...job.request, share: false })}>
                {t("project.join.acceptAlone")}
              </Button>
            )}
            <Button variant="outline" disabled={busy} onClick={() => void check(job.request.invitation)}>
              {t("project.join.edit")}
            </Button>
          </>
        )}
        {job.state === "done" && (
          <Button variant="brand" onClick={() => onDone(job.path)}>
            {t("project.join.openProject")}
          </Button>
        )}
        {!running && (
          <Button variant="ghost" disabled={busy} onClick={() => (setJob(null), setPreview(null), setText(""), setError(null))}>
            {t("project.join.another")}
          </Button>
        )}
        {!running && toAdd}
      </div>
    );
  }

  if (!preview) {
    return (
      <form
        className="flex flex-col gap-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void check(text.trim());
        }}
      >
        <Heading>{t("project.join.paste")}</Heading>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label={t("project.join.paste")}
          rows={3}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={`${FIELD} py-2`}
        />
        {alert}
        <Button type="submit" variant="brand" disabled={busy || !text.trim()}>
          {busy ? t("project.join.checking") : t("project.join.check")}
        </Button>
        {toAdd}
      </form>
    );
  }

  const { code, board, clone, identity } = preview;
  const hasCode = code.access.state !== "no" && (clone !== null || code.access.state === "yes");
  const canShare = hasCode && board.found === true;
  const goesPublic = canShare && board.visibility === "public" && !clone?.shared;
  const who = identity.name ? `${identity.name}${identity.email ? ` <${identity.email}>` : ""}` : identity.email;
  const request = (share: boolean): JoinRequest => ({
    invitation: text,
    path: clone?.path ?? path.trim(),
    share,
    ...(share && goesPublic ? { acceptPublic } : {}),
    ...(share && history ? { history } : {}),
  });
  const missing = !clone && !path.trim().startsWith("/");

  return (
    <div className="flex flex-col gap-3 text-sm">
      <Heading>{t("project.join.review")}</Heading>
      <Side label={t("project.join.code")} address={code.address} access={code.access} />
      <Side
        label={t("project.join.board")}
        address={board.address}
        access={board.access}
        note={t(board.separate ? "project.join.board.separate" : "project.join.board.same")}
      />
      {clone ? (
        <p>
          {t("project.join.clone")} <span className="break-all font-mono text-xs">{clone.path}</span>
        </p>
      ) : (
        <label className="flex flex-col gap-1">
          <span className="font-medium">{t("project.join.folder")}</span>
          <input
            value={path}
            onChange={(e) => {
              setPath(e.target.value);
              setOutside(null);
              setError(null);
            }}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className={`${FIELD} h-10 font-mono`}
          />
        </label>
      )}
      <p>{who ? t("project.join.identity", { identity: who }) : t("project.join.noIdentity")}</p>
      {canShare && <p className="font-medium">{t("project.join.visible")}</p>}

      {canShare && clone?.needsHistory && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 font-medium">{t("project.share.moveAsk", { remote: board.address })}</legend>
          {(["now", "all"] as const).map((v) => (
            <label key={v} className="flex items-start gap-2">
              <input type="radio" name="join-history" checked={history === v} onChange={() => setHistory(v)} />
              <span>
                <span className="font-medium">{t(v === "now" ? "project.share.moveNow" : "project.share.moveAll")}</span>
                <br />
                {t(v === "now" ? "project.share.moveNowHint" : "project.share.moveAllHint")}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {goesPublic && (
        <div className={BOX}>
          <p>{t("project.share.public", { remote: board.address })}</p>
          <label className="flex items-start gap-2 font-medium">
            <input type="checkbox" checked={acceptPublic} onChange={(e) => setAcceptPublic(e.target.checked)} />
            <span>{t("project.share.acceptPublic")}</span>
          </label>
        </div>
      )}

      {code.access.state === "no" && (
        <div className={BOX}>
          <AskAccess address={code.address} />
        </div>
      )}
      {hasCode && board.found !== true && (
        <div className={BOX}>
          {board.access.state === "yes" ? <p>{t("project.join.why.noBoard")}</p> : board.access.state === "no" && <AskAccess address={board.address} />}
          <p>{t("project.join.alone")}</p>
        </div>
      )}

      {alert}
      {outside && (
        <Button variant="outline" disabled={busy} onClick={() => void accept(outside)}>
          {t("project.join.useFolder")}
        </Button>
      )}
      {canShare && (
        <Button
          variant="brand"
          disabled={busy || missing || (goesPublic && !acceptPublic) || (clone?.needsHistory === true && !history)}
          onClick={() => void accept(request(true))}
        >
          {t("project.join.accept")}
        </Button>
      )}
      {hasCode && !canShare && (
        <Button variant="brand" disabled={busy || missing} onClick={() => void accept(request(false))}>
          {t("project.join.acceptAlone")}
        </Button>
      )}
      {!canShare && (
        <Button variant="outline" disabled={busy} onClick={() => void check(text)}>
          {t("project.join.recheck")}
        </Button>
      )}
      <Button variant="ghost" disabled={busy} onClick={() => (setPreview(null), setError(null), setOutside(null))}>
        {t("project.join.back")}
      </Button>
    </div>
  );
}
