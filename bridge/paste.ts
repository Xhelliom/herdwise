// A long reply typed into Claude Code goes as ONE bracketed paste (docs/reference/HERDR_API.md, "send_text").
//
// `pane.send_text` writes raw bytes. On a macOS host the PTY hands them to Claude in ~1 KB reads,
// Claude makes each read over 800 characters its own paste token, and a short last read wipes the
// earlier ones: only the end of the message arrives (upstream #349, 12,029 sent / 787 received).
// Framed as ESC[200~ … ESC[201~, Claude takes the whole text as one paste. Not reproduced on Linux
// (13 KB arrived whole raw), so this is a hedge for the hosts where the reads are small.
import type { EngineSnapshot } from "./state-engine.ts";

/** At or under this many characters no PTY read can exceed Claude's paste threshold. */
const PASTE_MIN_CHARS = 800;
const PASTE_START = "\u001b[200~";
const PASTE_END = "\u001b[201~";

/** Line breaks and tabs stay; every other control byte (C0, DEL, C1) goes, so ESC[201~ in the text can't end the paste early. */
function keeps(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  return ch === "\n" || ch === "\t" || (code >= 0x20 && (code < 0x7f || code > 0x9f));
}

/**
 * Text typed into a terminal, minus its control bytes (S9, revue 2026-12): a card spec, a comment or
 * an agent's text must not carry an escape sequence into the program on the other side, whatever its
 * length or the program. Keys are sent apart (`send_keys`), so nothing legitimate is lost.
 */
export function stripControls(text: string): string {
  return [...text].filter(keeps).join("");
}

/** A whole escape sequence — CSI, OSC and its kin with their text, or a short one — so no « [31m » is left behind. */
const ESCAPES = /(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]|(?:\u001b[\]PX^_]|[\u0090\u0098\u009d-\u009f])[^\u0007\u001b\u009c]*(?:\u0007|\u001b\\|\u009c)?|\u001b[ -/]*[0-~]?/g;

/** What a name — a card's, a phase's, a person's — may take in a message typed to an agent. */
export const MAX_NAME = 80;
/** The same for a sentence: a reason, a step, a decision. */
export const MAX_SENTENCE = 500;

/**
 * A name or a sentence set INSIDE a message typed to an agent: one line, no control byte, escape
 * sequence nor invisible character, at most `max` characters. It may come from a peer (the shared
 * journal), so every one goes through here; not a text → "".
 */
export function terminalLine(value: unknown, max = MAX_NAME): string {
  if (typeof value !== "string") return "";
  const line = [...value.replace(ESCAPES, "").replace(/[\s\p{Cc}\p{Z}]+/gu, " ").replace(/[\p{Cf}\p{Cs}\p{Co}]/gu, "").trim()];
  return line.length > max ? `${line.slice(0, max - 1).join("")}…` : line.join("");
}

/** The most a quoted text — a review, a report — may take in a message typed to an agent. */
const MAX_QUOTE = 8000;

/** Someone else's long text set INSIDE a message typed to an agent: bounded, and every line of it marked, so it cannot pass for the message. */
export function quoted(text: string): string {
  return text.trim().slice(0, MAX_QUOTE).split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/).map((l) => `> ${l}`).join("\n");
}

/**
 * The bytes to type for `text` into `paneId`: framed as a bracketed paste when the pane runs Claude
 * Code and the text is long, bare otherwise — control bytes stripped in both cases. Only Claude: a program that never enabled
 * bracketed-paste mode would show the markers as text (herdr passes them through unchecked).
 */
export function asPaste(snap: EngineSnapshot | undefined, paneId: string, raw: string): string {
  const text = stripControls(raw);
  if (text.length <= PASTE_MIN_CHARS) return text;
  if (!snap || snap.bridge === "disconnected") return text;
  if (snap.agents.find((a) => a.paneId === paneId)?.agent !== "claude") return text;
  return `${PASTE_START}${text}${PASTE_END}`;
}
