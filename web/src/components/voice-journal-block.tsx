import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";

import { getLocale, useT } from "@/i18n";
import { apiRequest } from "@/lib/api";

// What was said in the last live calls (bridge/voice-journal.ts): read once when Settings opens, no poll.
type Who = "operator" | "voice" | "delegation" | "reply" | "nudge" | "step";
interface CallJournal {
  call: string;
  target: string;
  at: number;
  turns: { at: number; who: Who; text: string; ms?: number }[];
}

const LABEL = {
  operator: "settings.callJournal.operator",
  voice: "settings.callJournal.voice",
  delegation: "settings.callJournal.delegation",
  reply: "settings.callJournal.reply",
  nudge: "settings.callJournal.nudge",
  step: "settings.callJournal.step",
} as const;

/** What the time before each step of a delegation was spent on (bridge/voice-journal.ts). */
const STEP: Record<string, "settings.callJournal.step.received" | "settings.callJournal.step.model" | "settings.callJournal.step.typed" | "settings.callJournal.step.reply" | "settings.callJournal.step.voiced" | "settings.callJournal.step.handed"> = {
  received: "settings.callJournal.step.received",
  model: "settings.callJournal.step.model",
  typed: "settings.callJournal.step.typed",
  reply: "settings.callJournal.step.reply",
  voiced: "settings.callJournal.step.voiced",
  handed: "settings.callJournal.step.handed",
};

const time = (at: number, opts: Intl.DateTimeFormatOptions) => new Date(at).toLocaleString(getLocale(), opts);
const nameOf = (target: string) => target.split(/[\\/]/).filter(Boolean).at(-1) ?? target;

export function VoiceJournalBlock() {
  const t = useT();
  const seconds = (ms: number) => (ms / 1000).toLocaleString(getLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const textOf = ({ who, text, ms }: CallJournal["turns"][number]) => {
    const label = who === "step" ? STEP[text] : undefined;
    return label ? `${t(label)}${ms === undefined ? "" : `${getLocale() === "fr" ? " : " : ": "}${seconds(ms)} s`}` : text;
  };
  const [calls, setCalls] = useState<CallJournal[] | null>(null);
  useEffect(() => void apiRequest<{ calls: CallJournal[] }>("/api/voice/journal").then((r) => setCalls(r.calls), () => setCalls([])), []);
  if (!calls) return null;
  return (
    <div className="space-y-3 border-t p-4">
      <div className="text-sm">
        <h3 className="font-medium">{t("settings.callJournal.title")}</h3>
        <p className="text-muted-foreground">{t(calls.length ? "settings.callJournal.hint" : "settings.callJournal.empty")}</p>
      </div>
      {calls.length > 0 && (
        <ul className="divide-y rounded-md border">
          {calls.map((c) => (
            <li key={c.call}>
              <details className="group">
                <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 px-3 text-sm">
                  <span className="min-w-0 flex-1 truncate font-medium">{nameOf(c.target)}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{time(c.at, { dateStyle: "short", timeStyle: "short" })}</span>
                  <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                </summary>
                <ol className="space-y-2 px-3 pb-3 text-sm">
                  {c.turns.map((turn, i) => (
                    <li key={i} className={turn.who === "voice" || turn.who === "operator" ? "" : "text-muted-foreground"}>
                      <span className="mr-2 text-xs text-muted-foreground tabular-nums">{time(turn.at, { timeStyle: "medium" })}</span>
                      <span className="font-medium">{t(LABEL[turn.who])}</span> — <span className="whitespace-pre-wrap">{textOf(turn)}</span>
                    </li>
                  ))}
                </ol>
              </details>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
