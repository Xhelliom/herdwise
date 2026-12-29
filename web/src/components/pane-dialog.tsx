import { ChevronRight, Clock } from "lucide-react";

import { QuestionHeading } from "@/components/option-button";
import { PromptSelectBlock } from "@/components/prompt-select-block";
import { WizardBlock } from "@/components/wizard-block";
import { PreviewSelectBlock, type PreviewBlockAction } from "@/components/preview-select-block";
import { MultiSelectBlock } from "@/components/multi-select-block";
import type { MultiSelectIntent } from "@/lib/multi-select-action";
import { adapterFor } from "@/lib/harness";
import { parseAnsi } from "@/lib/ansi";
import { splitLines } from "@/lib/blocks";
import { useT } from "@/i18n";
import type {
  Block,
  MultiSelectModel,
  PreviewSelectModel,
  PromptModel,
  PromptOption,
  WizardModel,
} from "@/lib/blocks";

// What a conversation view adds to the transcript from the live pane, shared by the reading view and the
// orchestrator's window: the dialog on screen as native buttons, and the messages still queued.

/** The dialog (prompt/wizard/preview/multi-select) on this screen, or null. */
export function findDialog(screen: string, agent: string | undefined): Block | null {
  return (adapterFor(agent)?.buildBlocks(splitLines(parseAnsi(screen))) ?? []).find((b) => b.kind !== "raw") ?? null;
}

export function DialogCard({
  block,
  disabled,
  onPromptAction,
  onWizardAction,
  onFreeText,
  onPreviewAction,
  onMultiSelectAction,
}: {
  block: Block | null;
  disabled?: boolean;
  onPromptAction?: (option: PromptOption, prompt: PromptModel) => void | Promise<void>;
  onWizardAction?: (keys: string[], wizard: WizardModel) => void | Promise<void>;
  onFreeText?: (text: string, model: PromptModel | WizardModel) => void | Promise<void>;
  onPreviewAction?: (action: PreviewBlockAction, preview: PreviewSelectModel) => void | Promise<void>;
  onMultiSelectAction?: (action: MultiSelectIntent, multi: MultiSelectModel) => void | Promise<void>;
}) {
  if (!block) return null;
  // `question` isn't repeated for wizard/preview/multi-select (each block carries its own heading); a
  // single-choice prompt-select doesn't, because in the mirror it stays visible in the raw scrollback
  // just above (option-button.tsx), which a conversation view has none of — so it gets one here.
  return (
    <div className="pt-2">
      {block.kind === "prompt-select" ? (
        <>
          {/* A `subject` already says what is asked, inside the block. */}
          {block.prompt.subject ? null : <QuestionHeading>{block.prompt.question}</QuestionHeading>}
          <PromptSelectBlock
            prompt={block.prompt}
            disabled={disabled}
            onAction={(option) => onPromptAction?.(option, block.prompt)}
            onFreeText={onFreeText && ((text) => onFreeText(text, block.prompt))}
          />
        </>
      ) : block.kind === "wizard" ? (
        <WizardBlock
          wizard={block.wizard}
          disabled={disabled}
          onAction={(keys) => onWizardAction?.(keys, block.wizard)}
          onFreeText={onFreeText && ((text) => onFreeText(text, block.wizard))}
        />
      ) : block.kind === "preview-select" ? (
        <PreviewSelectBlock preview={block.preview} disabled={disabled} onAction={(action) => onPreviewAction?.(action, block.preview)} />
      ) : block.kind === "multi-select" ? (
        <MultiSelectBlock multi={block.multi} disabled={disabled} onAction={(action) => onMultiSelectAction?.(action, block.multi)} />
      ) : null}
    </div>
  );
}

export function QueuedMessages({ queued }: { queued: string[] }) {
  const t = useT();
  if (queued.length === 0) return null;
  return (
    // Folded: a queue of long messages would otherwise push the conversation off screen.
    <details className="group mt-3 rounded-md border border-dashed bg-muted/30 px-3 py-2">
      <summary className="flex cursor-pointer list-none [&::-webkit-details-marker]:hidden items-center gap-1.5 text-xs text-muted-foreground">
        <ChevronRight className="size-3 transition-transform group-open:rotate-90" />
        <Clock className="size-3" />
        {t("pane.reading.queue", { count: queued.length })}
      </summary>
      <div className="mt-1 space-y-1.5">
        {queued.map((text, i) => (
          <div key={i} className="whitespace-pre-wrap break-words text-base text-muted-foreground">
            {text}
          </div>
        ))}
      </div>
    </details>
  );
}
