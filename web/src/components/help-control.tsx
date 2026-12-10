import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Check, CircleHelp } from "lucide-react";

import { ButtonsPaneContext } from "@/components/action-buttons";
import { AddProjectSheet } from "@/components/add-project-sheet";
import { MENU_ITEM, MoreActions } from "@/components/project-more";
import { Button, buttonVariants } from "@/components/ui/button";
import { usePushControl } from "@/hooks/use-push";
import { ChatInput } from "@/components/ui/chat/chat-input";
import { SendButton } from "@/components/ui/chat/send-button";
import { BottomSheet } from "@/components/ui/sheet";
import { TranscriptView } from "@/components/transcript-view";
import { useT } from "@/i18n";
import { ApiError, fetchHistory, sendKeys, sendReply } from "@/lib/api";
import { boardErrorMessage, fetchHelp, orchestratorPath, startHelp, type OrchestratorState } from "@/lib/board";
import { setStatus } from "@/lib/status";
import { addTickPull } from "@/lib/tick";
import { markWelcomed, readFirstSteps, stepsDone, welcomed, type FirstSteps } from "@/lib/first-steps";
import type { TranscriptEntry } from "@/lib/types";

// The « Aide » agent (ADR 0066). One row in the header's one « ⋯ », one at the top of Settings, one sheet:
// it starts on the operator's tap, then it is a plain conversation. Its state and thread are read on the
// poll tick while the sheet is open — no timer of its own.

const TURNS = 40;

type View = { state: OrchestratorState | null; entries: TranscriptEntry[] };

/** Each first step is an action with its button; the tick only says « done ». */
function FirstStepsList({ steps, onAddProject, onLeave, onChanged }: { steps: FirstSteps; onAddProject: () => void; onLeave: () => void; onChanged: () => void }) {
  const t = useT();
  const push = usePushControl();
  const [pushError, setPushError] = useState<string | null>(null);
  async function enable() {
    setPushError(null);
    const res = await push.setEnabled(true).catch(() => ({ ok: false as const, reason: undefined }));
    if (res.ok) onChanged();
    else setPushError(t(`settings.push.err.${res.reason ?? "default"}`));
  }
  const rows = [
    {
      id: "project",
      done: steps.project,
      action: (
        <Button size="sm" onClick={onAddProject}>
          {t("aide.step.project")}
        </Button>
      ),
    },
    {
      id: "phone",
      done: steps.phone,
      action: (
        <Button size="sm" disabled={push.busy} onClick={() => void enable()}>
          {t("aide.step.phone.do")}
        </Button>
      ),
    },
    {
      id: "orchestrator",
      done: steps.orchestrator,
      action: steps.repo ? (
        <Link to={orchestratorPath(steps.repo)} onClick={onLeave} className={buttonVariants({ size: "sm" })}>
          {t("aide.step.orchestrator.do")}
        </Link>
      ) : (
        <Button size="sm" disabled>
          {t("aide.step.orchestrator.do")}
        </Button>
      ),
    },
  ] as const;
  return (
    <ul className="flex flex-col gap-3 text-sm" aria-label={t("aide.steps")}>
      {rows.map(({ id, done, action }) => (
        <li key={id} data-done={done} className="flex items-center gap-3">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium">{t(`aide.step.${id}`)}</span>
            <span className="text-muted-foreground">{t(`aide.step.${id}.why`)}</span>
            {id === "phone" && pushError && (
              <span role="alert" className="text-destructive">
                {pushError}
              </span>
            )}
          </span>
          {done ? (
            <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
              <Check className="size-4 text-emerald-500" aria-hidden="true" />
              {t("aide.step.done")}
            </span>
          ) : (
            <span className="shrink-0">{action}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Why the help agent did not start, in words that say what to do. */
function startProblem(e: unknown, t: ReturnType<typeof useT>): string {
  const kind = e instanceof ApiError ? e.kind : undefined;
  if (kind === "claude-missing") return t("aide.err.missing");
  if (kind === "claude-loggedOut") return t("aide.err.login");
  return t("aide.err.other", { reason: boardErrorMessage(e) });
}

export function HelpSheet({ open, onClose, welcome = false }: { open: boolean; onClose: () => void; welcome?: boolean }) {
  const t = useT();
  const [steps, setSteps] = useState<FirstSteps | null>(null);
  useEffect(() => {
    if (!open) return;
    setProblem(null);
    let live = true;
    void readFirstSteps().then((s) => live && setSteps(s));
    return () => {
      live = false;
    };
  }, [open]);
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const list = steps && (
    <FirstStepsList
      steps={steps}
      onAddProject={() => {
        onClose();
        setAdding(true);
      }}
      onLeave={onClose}
      onChanged={() => void readFirstSteps().then(setSteps)}
    />
  );
  const [view, setView] = useState<View>({ state: null, entries: [] });
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const scroller = useRef<HTMLDivElement>(null);

  const pull = useCallback(async () => {
    const state = await fetchHelp().catch(() => null);
    const entries = state?.paneId ? await fetchHistory(state.paneId, { limit: TURNS }).then((r) => (r.available ? r.entries : []), () => []) : [];
    return () => setView({ state, entries });
  }, []);
  useEffect(() => {
    if (!open) return;
    let live = true;
    void pull().then((show) => live && show());
    const off = addTickPull(pull);
    return () => {
      live = false;
      off();
    };
  }, [open, pull]);
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [view.entries]);

  const refresh = () => void pull().then((show) => show());
  const paneId = view.state?.paneId;

  async function start() {
    setBusy(true);
    setProblem(null);
    try {
      await startHelp();
    } catch (e) {
      setProblem(startProblem(e, t));
    } finally {
      setBusy(false);
      refresh();
    }
  }
  async function send() {
    const msg = draft.trim();
    if (!msg || !paneId) return;
    setBusy(true);
    try {
      const res = await sendReply(paneId, msg);
      if (res.ok === false) throw new Error(res.error ?? t("pane.sendFailed"));
      setDraft("");
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    } finally {
      setBusy(false);
      refresh();
    }
  }

  return (
    <>
    <BottomSheet open={open} onClose={onClose} title={t("aide.title")} className="h-[94dvh] max-h-[94dvh]">
      <div data-vaul-no-drag className="flex h-full min-h-0 flex-col gap-2">
        {!paneId ? (
          <div className="flex flex-col gap-3 p-4">
            {welcome && <p className="text-sm font-medium">{t("aide.welcome")}</p>}
            {list}
            <p className="text-sm text-muted-foreground">{t("aide.intro")}</p>
            <Button variant="brand" className="self-start" disabled={busy} onClick={() => void start()}>
              {busy ? t("aide.starting") : t("aide.start")}
            </Button>
            {problem && (
              <p role="alert" className="text-sm text-destructive">
                {problem}
              </p>
            )}
          </div>
        ) : (
          <>
            {steps && !stepsDone(steps) && list}
            <div ref={scroller} className="min-h-32 flex-1 overflow-y-auto" aria-label={t("aide.thread")}>
              {view.entries.length > 0 ? (
                <div className="flex min-h-full flex-col justify-end">
                  <ButtonsPaneContext.Provider value={paneId}>
                    <TranscriptView entries={view.entries} />
                  </ButtonsPaneContext.Provider>
                </div>
              ) : (
                <p className="p-2 text-sm text-muted-foreground">{t("aide.warmingUp")}</p>
              )}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <ChatInput
                aria-label={t("aide.message")}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  void send();
                }}
                rows={1}
                placeholder={t("aide.placeholder")}
                send={
                  <SendButton
                    type="submit"
                    label={t("aide.send")}
                    stopLabel={t("pane.stop")}
                    hasContent={draft.trim() !== ""}
                    working={!!view.state?.working}
                    busy={busy}
                    onStop={() => void sendKeys(paneId, ["Escape"]).then(refresh)}
                  />
                }
              />
            </form>
          </>
        )}
      </div>
    </BottomSheet>
    {adding && <AddProjectSheet open onClose={() => setAdding(false)} exclude={[]} />}
    </>
  );
}

/** « Aide » for a header « ⋯ »: `open` is the row's tap, `sheet` stays mounted outside the menu that closes. */
export function useHelp() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [welcome, setWelcome] = useState(false);
  // Once per page load (the header remounts per screen), and only on a fresh install, never the agent.
  useEffect(() => {
    if (checked || welcomed()) return;
    checked = true;
    void readFirstSteps().then((s) => {
      if (s?.fresh) {
        setWelcome(true);
        setOpen(true);
      }
    });
  }, []);
  // The first closing says where the sheet comes back from, for a few seconds.
  const [hint, setHint] = useState(false);
  useEffect(() => {
    if (!hint) return;
    const timer = setTimeout(() => setHint(false), 6000);
    return () => clearTimeout(timer);
  }, [hint]);
  const close = () => {
    setOpen(false);
    if (!welcomed()) setHint(true);
    markWelcomed();
  };
  return { label: t("aide.menu"), open: () => setOpen(true), hint, sheet: <HelpSheet open={open} onClose={close} welcome={welcome} /> };
}
let checked = false;
/** Test seam: forget the once-per-load check. */
export const resetWelcomeCheck = () => {
  checked = false;
};

/** The header's one « ⋯ »: the screen's own rows (`children`), then « Aide ». */
export function HelpMenu({ label, children }: { label?: string; children?: ReactNode }) {
  const t = useT();
  const help = useHelp();
  return (
    <>
      <span className="relative inline-flex">
        <MoreActions label={label ?? t("aide.more")}>
          {children}
          <button type="button" role="menuitem" className={MENU_ITEM} onClick={help.open}>
            <CircleHelp className="size-4" aria-hidden="true" />
            {help.label}
          </button>
        </MoreActions>
        {help.hint && (
          <span role="status" className="pointer-events-none absolute right-0 top-full z-40 mt-2 w-56 rounded-lg border bg-popover p-2.5 text-sm text-popover-foreground shadow-(--shadow-3)">
            <span aria-hidden="true" className="absolute -top-1.5 right-4 size-3 rotate-45 border-l border-t bg-popover sm:right-2.5" />
            {t("aide.hint")}
          </span>
        )}
      </span>
      {help.sheet}
    </>
  );
}

/** The top of Settings: the same sheet, one tap away. */
export function HelpEntry() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" className="self-start" onClick={() => setOpen(true)}>
        {t("aide.settings")}
      </Button>
      <HelpSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}
