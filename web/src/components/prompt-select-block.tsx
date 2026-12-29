import { useState } from "react";
import { Check, Loader2 } from "lucide-react";

import type { PromptFamily, PromptModel, PromptOption } from "@/lib/blocks";
import { FreeTextRow, OptionButton, OptionGroupCaption, PromptPanel } from "@/components/option-button";
import { t } from "@/i18n";

export interface PromptSelectBlockProps {
  /** The detected dialog: question (screen-reader label) + selectable options as buttons. */
  prompt: PromptModel;
  /**
   * Injected send handler (from AgentChat). Presentational contract: this component NEVER touches
   * the network — it just reflects the sending state while the handler runs the race guard and
   * sends the option's keys. Returning/throwing simply clears the busy state.
   */
  onAction: (option: PromptOption) => void | Promise<void>;
  /** Injected free-text handler; the dialog's "Type something." row renders only when it is given. */
  onFreeText?: (text: string) => void | Promise<void>;
  /** Read-only device or a gone pane: buttons still render (for context) but can't be pressed. */
  disabled?: boolean;
}

// Family-aware caption above the options — orients the reader ("the terminal is asking you
// something") without repeating the question, which stays in the raw scrollback just above.
const FAMILY_CAPTION: Record<PromptFamily, () => string> = {
  select: () => t("pane.dialog.select"),
  permission: () => t("pane.dialog.permission"),
  trust: () => t("pane.dialog.trust"),
  plan: () => t("pane.dialog.plan"),
  picker: () => t("pane.dialog.select"),
};

// Native, tappable rendering of a Claude single-choice dialog. Every visible string — the option
// label and its description — is a React text node (the XSS boundary is unchanged; nothing is ever
// set as innerHTML). Real <button>s, so they're keyboard-focusable and screen-reader-announced; the
// group is labelled by the question (which stays visible in the raw scrollback just above, so it's
// not repeated here). Each row leads with its terminal-menu digit (KeyBadge) so the mapping is
// visible. One option can be in flight at a time — its spinner shows and the rest lock, preventing a
// double-send.
// An unnumbered dialog's options are an arrow walk: the pointed row shows the terminal's own glyph.
const KEY_BADGE: Record<string, string> = { Enter: "❯", Up: "↑", Down: "↓" };

const INTENT_LABEL: Record<NonNullable<PromptOption["intent"]>, () => string> = {
  once: () => t("pane.permission.once"),
  always: () => t("pane.permission.always"),
  reject: () => t("pane.permission.reject"),
  confirm: () => t("pane.permission.confirm"),
  cancel: () => t("pane.dialog.cancel"),
  next: () => t("pane.dialog.next"),
  submit: () => t("pane.dialog.submit"),
};

export function PromptSelectBlock({ prompt, onAction, onFreeText, disabled }: PromptSelectBlockProps) {
  const [sending, setSending] = useState<number | null>(null);

  async function press(index: number, option: PromptOption) {
    if (disabled || sending !== null) return;
    setSending(index);
    try {
      await onAction(option);
    } finally {
      setSending(null);
    }
  }

  // The free-text row keeps its place in the terminal's order (above "Chat about this").
  const free = prompt.freeText;
  const freeRow =
    free && onFreeText ? (
      <FreeTextRow
        key="free"
        keyLabel={prompt.family === "permission" ? undefined : free.n}
        label={prompt.family === "permission" ? t("pane.permission.reason") : undefined}
        disabled={disabled || sending !== null}
        onSubmit={onFreeText}
      />
    ) : null;
  const freeAt = free ? prompt.options.findIndex((o) => Number(o.keys[0]) > free.n) : -1;

  return (
    <PromptPanel ariaLabel={prompt.question}>
      <OptionGroupCaption>{FAMILY_CAPTION[prompt.family]()}</OptionGroupCaption>
      {prompt.subject ? (
        <pre className="max-h-[40dvh] overflow-auto whitespace-pre-wrap break-words rounded-md bg-terminal-background px-2.5 py-1.5 font-mono text-xs text-terminal-foreground">
          {prompt.subject}
        </pre>
      ) : null}
      {prompt.cropped ? <p className="px-0.5 text-xs text-status-blocked">{t("pane.permission.cropped")}</p> : null}
      <div className="flex flex-col gap-1">
        {prompt.options.map((option, index) => {
          const busy = sending === index;
          return [
            index === freeAt ? freeRow : null,
            <OptionButton
              key={index}
              tone={busy ? "busy" : option.current ? "selected" : "default"}
              keyLabel={option.intent ? undefined : option.badge ?? KEY_BADGE[option.keys[0]!] ?? option.keys[0]}
              label={option.intent ? INTENT_LABEL[option.intent]() : option.label}
              description={option.description}
              disabled={disabled || sending !== null}
              onClick={() => press(index, option)}
              trailing={
                busy ? (
                  <Loader2
                    className="mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground"
                    aria-label={t("pane.dialog.sending")}
                  />
                ) : option.current ? (
                  <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-label={t("pane.dialog.current")} />
                ) : null
              }
            />,
          ];
        })}
        {freeAt === -1 ? freeRow : null}
        {prompt.family === "picker" ? (
          <OptionButton
            label={t("pane.dialog.cancel")}
            disabled={disabled || sending !== null}
            onClick={() => press(prompt.options.length, { label: "", keys: ["Escape"] })}
          />
        ) : null}
      </div>
    </PromptPanel>
  );
}
