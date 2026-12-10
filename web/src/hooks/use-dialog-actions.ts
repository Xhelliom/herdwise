import { useCallback, useRef } from "react";

import type { PreviewBlockAction } from "@/components/preview-select-block";
import { useT } from "@/i18n";
import type { MultiSelectModel, PreviewSelectModel, PromptModel, PromptOption, WizardModel } from "@/lib/blocks";
import { submitFreeText, type FreeTextModel } from "@/lib/free-text-action";
import { submitMultiSelectIntent, type MultiSelectIntent } from "@/lib/multi-select-action";
import { submitPreviewKeys, submitPreviewNote, submitPreviewOption } from "@/lib/preview-action";
import { submitPromptOption } from "@/lib/prompt-action";
import { setStatus } from "@/lib/status";
import { submitWizardKeys } from "@/lib/wizard-action";

/** The taps on a pane's dialog buttons, the same from every screen that shows them. */
export function useDialogActions(args: {
  paneId: string;
  session?: string;
  requestedLines: number;
  /** The revision of the screen the buttons were read from — the race guard checks a tap against it. */
  revision: number;
  readOnly: boolean;
  /** Pull the pane again (the menu changed under the tap). */
  revalidate: () => void;
  /** The keys went through. */
  onSent: () => void;
}) {
  const { paneId, session, requestedLines, revision, readOnly } = args;
  const t = useT();
  // Read through a ref so the handlers stay stable across renders (AnsiOutput is memoised on them).
  const latest = useRef(args);
  latest.current = args;
  const revalidate = useCallback(() => latest.current.revalidate(), []);
  const onSent = useCallback(() => latest.current.onSent(), []);

  // Tap a prompt-select option. This can type into a real terminal, so it runs the revision-based
  // race guard first (fresh fetch → revision + re-derived-menu equality); only a clean match sends
  // the option's keys. The guard checks against the FROZEN pair's revision — the menu the user
  // tapped was derived from `shown.text`, so `revision` is the revision of what they saw
  // (the live `revision` prop may have advanced under a frozen mirror). A stale tap is discarded
  // with a "menu changed" notice and a revalidate; a clean send snaps back to the tail so the
  // result is visible. The free-text row has its own handler (handleFreeText).
  const handlePromptAction = useCallback(
    async (option: PromptOption, prompt: PromptModel) => {
      if (readOnly) {
        setStatus(t("pane.readOnlyStatus"), "error");
        return;
      }
      const result = await submitPromptOption({
        paneId,
        session,
        requestedLines,
        detectedRevision: revision,
        prompt,
        option,
      });
      if (result.status === "sent") {
        onSent();
      } else if (result.status === "changed") {
        setStatus(t("pane.changed.menu"), "warn");
        revalidate();
      } else {
        setStatus(result.error || t("pane.sendFailed"), "error");
      }
    },
    [readOnly, paneId, session, requestedLines, revision, revalidate, onSent, t],
  );

  // Answer a dialog's "Type something." row: same guard, then digit → text → Enter.
  const handleFreeText = useCallback(
    async (text: string, model: FreeTextModel) => {
      if (readOnly) {
        setStatus(t("pane.readOnlyStatus"), "error");
        return;
      }
      const result = await submitFreeText({ paneId, session, requestedLines, detectedRevision: revision, model, text });
      if (result.status === "sent") {
        onSent();
      } else if (result.status === "changed") {
        setStatus(t("pane.changed.menu"), "warn");
        revalidate();
      } else {
        setStatus(result.error || t("pane.sendFailed"), "error");
      }
    },
    [readOnly, paneId, session, requestedLines, revision, revalidate, onSent, t],
  );

  // Tap a wizard control (an option digit, step navigation, or the review step's submit/cancel).
  // Same shape as handlePromptAction — the guard re-derives the wizard from a FRESH read and only
  // a clean match sends the single keystroke (incremental round-trip; grammar/WIZARD_NOTES.md).
  // gate: claude-only (see hasBlockGrammar) — wizard blocks only ever exist for a Claude pane
  // (buildBlocks gates on ctx.agent), so this handler can't fire for other agents.
  const handleWizardAction = useCallback(
    async (keys: string[], wizard: WizardModel) => {
      if (readOnly) {
        setStatus(t("pane.readOnlyStatus"), "error");
        return;
      }
      const result = await submitWizardKeys({
        paneId,
        session,
        requestedLines,
        detectedRevision: revision,
        wizard,
        keys,
      });
      if (result.status === "sent") {
        onSent();
      } else if (result.status === "changed") {
        setStatus(t("pane.changed.wizard"), "warn");
        revalidate();
      } else {
        setStatus(result.error || t("pane.sendFailed"), "error");
      }
    },
    [readOnly, paneId, session, requestedLines, revision, revalidate, onSent, t],
  );

  // Tap a preview-dialog control (an option, the note add/edit/remove, or the wizard step nav).
  // Same guard-first shape as the two handlers above, but the choreography behind an intent is
  // MULTI-step (digit→verify→Enter; n→verify→type→Escape — see lib/preview-action.ts and
  // grammar/NOTES_NOTES.md), so the handler dispatches on the intent kind.
  // gate: claude-only (see hasBlockGrammar) — preview blocks only ever exist for a Claude pane.
  const handlePreviewAction = useCallback(
    async (action: PreviewBlockAction, preview: PreviewSelectModel) => {
      if (readOnly) {
        setStatus(t("pane.readOnlyStatus"), "error");
        return;
      }
      const base = {
        paneId,
        session,
        requestedLines,
        detectedRevision: revision,
        preview,
      };
      const result =
        action.kind === "option"
          ? await submitPreviewOption({ ...base, option: action.option })
          : action.kind === "note"
            ? await submitPreviewNote({ ...base, text: action.text })
            : await submitPreviewKeys({ ...base, keys: action.keys });
      if (result.status === "sent") {
        if (action.kind === "note") setStatus(action.text ? t("pane.note.saved") : t("pane.note.removed"), "success");
        onSent();
      } else if (result.status === "changed") {
        setStatus(t("pane.changed.dialog"), "warn");
        revalidate();
      } else {
        setStatus(result.error || t("pane.sendFailed"), "error");
        revalidate();
      }
    },
    [readOnly, paneId, session, requestedLines, revision, revalidate, onSent, t],
  );

  // Tap a multi-select control (toggle a checkbox, Submit, the "Chat about this" escape, or the
  // review screen's confirm/cancel). Same guard-first shape as the wizard handler — the guard
  // re-derives the dialog from a FRESH read; toggle sends one digit, Submit drives the closed-loop
  // Down→Up→verify→Enter macro (see lib/multi-select-action.ts). gate: claude-only (multi-select
  // blocks only ever exist for a Claude pane, buildBlocks gates on ctx.agent).
  const handleMultiSelectAction = useCallback(
    async (action: MultiSelectIntent, multi: MultiSelectModel) => {
      if (readOnly) {
        setStatus(t("pane.readOnlyStatus"), "error");
        return;
      }
      const result = await submitMultiSelectIntent({
        paneId,
        session,
        requestedLines,
        detectedRevision: revision,
        multi,
        intent: action,
      });
      if (result.status === "sent") {
        onSent();
      } else if (result.status === "changed") {
        setStatus(t("pane.changed.selection"), "warn");
        revalidate();
      } else {
        setStatus(result.error || t("pane.sendFailed"), "error");
      }
    },
    [readOnly, paneId, session, requestedLines, revision, revalidate, onSent, t],
  );

  return { handlePromptAction, handleFreeText, handleWizardAction, handlePreviewAction, handleMultiSelectAction };
}
