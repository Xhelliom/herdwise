// `opencode mini`'s dialogs, read off real 2.6.7 screens (fixtures opencode--v267-*.txt): a permission,
// its « always » confirmation, a question, the review of several. Plain text on purpose: hc returns the
// screen without colours, so WHICH answer is highlighted cannot be read, and no recipe may rely on it.
//
// Anything else — the full interface, a terminal under ~70 columns (another footer), a reworded or
// scrolled dialog — is not recognised: no button, the terminal's keys stay.

import { trimTrailingBlank, type Block, type PromptModel, type PromptOption, type StyledLine } from "../blocks";
import { isBlank, lineText } from "./claude/markers";
import { checkboxState, parseOptionRow, trailingMenuRows } from "./claude/prompt-select";
import type { HarnessAdapter } from "./types";

const PERMISSION_FOOTER = /^\s*Allow once(\s+Always allow)?\s+Reject\s+⇆ select\s+enter confirm\s+esc reject$/;
const ALWAYS_FOOTER = /^\s*Confirm\s+Cancel\s+⇆ select\s+enter confirm\s+esc cancel$/;
const REJECT_FOOTER = /^\s*Tell OpenCode what to do differently\s+enter confirm\s+esc cancel$/;
// An error, when there is one, is written after the hints.
const QUESTION_FOOTER = /^\s*↑↓ select\s+enter choose\s+tab next\s+esc dismiss(\s+\S.*)?$/;
const REVIEW_FOOTER = /^\s*enter submit\s+esc dismiss(\s+\S.*)?$/;
const EDIT_FOOTER = /^\s*enter save\s+esc dismiss$/;
const QUESTION_TITLE = /^\s*◆ Questions(?: \d+\/\d+)?$/;
const OWN_ANSWER = "Type your own answer";

// Rows above the footer a title is looked for in: the panel is 12 to 15 rows high.
const TITLE_SCAN = 24;

// « Reject » is where two Escapes always leave the highlight (reject screen, then back): from there the
// order is once · always · reject, and it wraps. A lost or doubled arrow then never grants more than asked.
const ONCE_KEYS = ["Escape", "Escape", "Right", "Enter"];
const ALWAYS_KEYS = ["Escape", "Escape", "Left", "Enter"];
const REJECT_KEYS = ["Escape", "Enter"];

interface Screen {
  texts: string[];
  /** The footer: the last written row. */
  end: number;
}

function screenOf(lines: StyledLine[]): Screen {
  const texts = lines.map((l) => lineText(l).trimEnd());
  return { texts, end: texts.findLastIndex((t) => !isBlank(t)) };
}

/** The FARTHEST title above the footer: a command that draws one of its own must not hide its first rows. */
function titleAbove({ texts, end }: Screen, title: RegExp): number {
  const from = Math.max(0, end - TITLE_SCAN);
  const i = texts.slice(from, end).findIndex((t) => title.test(t));
  return i === -1 ? -1 : from + i;
}

/** The permission panel's rows without its scrollbar, and whether that bar says more is hidden. */
function panel(rows: string[]): { subject: string; cropped: boolean } {
  const text = rows.map((r) => r.replace(/\s+[█▀▄]$/, "").replace(/^ {1,2}/, "").trimEnd()).join("\n");
  // title · blank · panel · two blanks · footer: the bar is full height when everything fits.
  return { subject: text.trim(), cropped: rows.slice(1, -2).some((r) => !r.endsWith("█")) };
}

interface Region {
  model: PromptModel;
  startLine: number;
}

function detectRegion(lines: StyledLine[]): Region | null {
  const s = screenOf(lines);
  if (s.end < 0) return null;
  return detectPermission(s) ?? detectQuestion(s) ?? detectReview(s);
}

function detectPermission(s: Screen): Region | null {
  const footer = s.texts[s.end]!;
  const asked = PERMISSION_FOOTER.exec(footer);
  if (!asked && !ALWAYS_FOOTER.test(footer)) return null;
  const title = titleAbove(s, asked ? /^\s*△ Permission required$/ : /^\s*△ Always allow$/);
  if (title === -1) return null;
  const { subject, cropped } = panel(s.texts.slice(title + 1, s.end));
  if (!subject) return null;
  const options: PromptOption[] = asked
    ? [
        { label: "Allow once", keys: ONCE_KEYS, intent: "once" },
        ...(asked[1] ? [{ label: "Always allow", keys: ALWAYS_KEYS, intent: "always" } as const] : []),
        { label: "Reject", keys: REJECT_KEYS, intent: "reject" },
      ]
    : [
        // Highlight moved to « Cancel » in the terminal: this Enter goes back, it grants nothing.
        { label: "Confirm", keys: ["Enter"], intent: "confirm" },
        { label: "Cancel", keys: ["Escape"], intent: "cancel" },
      ];
  return {
    startLine: title,
    model: {
      harness: "opencode",
      family: "permission",
      question: s.texts[title]!.trim().slice(2),
      subject,
      cropped,
      options,
      ...(asked ? { freeText: { n: options.length, pointed: false } } : {}),
      signature: s.texts.slice(title, s.end + 1).join("\n"),
    },
  };
}

/** A question's text, joined from the rows it wraps on. */
const paragraph = (rows: string[]) => rows.map((r) => r.trim()).filter(Boolean).join(" ");

function detectQuestion(s: Screen): Region | null {
  if (!QUESTION_FOOTER.test(s.texts[s.end]!)) return null;
  const title = titleAbove(s, QUESTION_TITLE);
  if (title === -1) return null;
  const rows = s.texts.flatMap((t, index) => {
    const row = index > title && index < s.end ? parseOptionRow(t) : null;
    return row ? [{ index, ...row }] : [];
  });
  // The free answer is always the last row: without it the list is cut, and a digit past 9 is not a key.
  const menu = trailingMenuRows(rows);
  const own = menu.at(-1);
  if (menu.length < 2 || menu.length > 9 || own?.label !== OWN_ANSWER) return null;
  const first = menu[0]!.index;
  const question = paragraph(s.texts.slice(title + 1, first));
  if (!question) return null;

  const options: PromptOption[] = menu.slice(0, -1).map((row, i) => {
    const box = checkboxState(row.label);
    const chosen = row.label.endsWith(" *"); // an answer already given, when the terminal came back to it
    return {
      label: box?.rest ?? (chosen ? row.label.slice(0, -2) : row.label),
      description: paragraph(s.texts.slice(row.index + 1, menu[i + 1]!.index)) || undefined,
      keys: [String(row.n)],
      current: box ? box.checked : chosen,
    };
  });
  // Several choices: a digit ticks, Tab goes on (refused by the terminal while nothing is ticked).
  if (checkboxState(menu[0]!.label) && options.some((o) => o.current)) {
    options.push({ label: "Next", keys: ["Tab"], intent: "next" });
  }
  return {
    startLine: first,
    model: {
      harness: "opencode",
      family: "select",
      question,
      options,
      freeText: { n: own.n, pointed: false },
      signature: s.texts.slice(title, s.end + 1).join("\n"),
    },
  };
}

function detectReview(s: Screen): Region | null {
  if (!REVIEW_FOOTER.test(s.texts[s.end]!)) return null;
  const title = titleAbove(s, /^\s*◆ Questions Review$/);
  if (title === -1) return null;
  const subject = s.texts.slice(title + 1, s.end).map((t) => t.trim()).join("\n").trim();
  if (!subject) return null;
  return {
    startLine: title,
    model: {
      harness: "opencode",
      family: "select",
      question: "Review",
      subject,
      options: [{ label: "Submit", keys: ["Enter"], intent: "submit" }],
      signature: s.texts.slice(title, s.end + 1).join("\n"),
    },
  };
}

export function detectOpenCodePrompt(lines: StyledLine[]): PromptModel | null {
  return detectRegion(lines)?.model ?? null;
}

/**
 * The EMPTY text field `mini` has open: the reason of a refusal, or the free answer to a question (with
 * the question it answers). Null when there is none, or when something is already typed in it.
 */
export function detectOpenCodeField(lines: StyledLine[]): { kind: "reason" } | { kind: "answer"; question: string } | null {
  const s = screenOf(lines);
  if (s.end < 0) return null;
  const footer = s.texts[s.end]!;
  if (REJECT_FOOTER.test(footer)) return titleAbove(s, /^\s*△ Reject permission$/) === -1 ? null : { kind: "reason" };
  if (!EDIT_FOOTER.test(footer)) return null;
  const title = titleAbove(s, QUESTION_TITLE);
  const field = s.texts.findLastIndex((t, i) => i < s.end && !isBlank(t));
  if (title === -1 || field <= title || s.texts[field]!.trim() !== "Type your answer") return null;
  return { kind: "answer", question: paragraph(s.texts.slice(title + 1, field)) };
}

function buildBlocks(lines: StyledLine[]): Block[] {
  const region = detectRegion(lines);
  if (!region) return [{ kind: "raw", lines }];
  const before = trimTrailingBlank(lines.slice(0, region.startLine));
  return [
    ...(before.length > 0 ? [{ kind: "raw", lines: before } as const] : []),
    { kind: "prompt-select", prompt: region.model, lines: lines.slice(region.startLine) },
  ];
}

export const openCodeAdapter: HarnessAdapter = { agent: "opencode", buildBlocks };
