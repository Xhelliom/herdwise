// What was said in each live call (ADR 0067), kept on this machine only: the operator's words, the voice's,
// each delegation and each answer, in order. One JSONL file per call under the state dir — skipped by the
// backup, never sent anywhere, deleted after 7 days. No timer: opening or reading a journal prunes.

import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

export const JOURNAL_DIR = "voice-journal";
export const JOURNAL_MS = 7 * 86_400_000;
const LISTED = 20;

/**
 * `nudge`: the bridge pushed the voice to delegate what it had just announced.
 * `step`: where a delegation got to ({@link Step} as its text), `ms` after the step before it.
 */
export type TurnKind = "operator" | "voice" | "delegation" | "reply" | "nudge" | "step";
/** Received by the bridge, small model done, typed to the agent, answer received, then answer taken by the voice from the bridge (`voiced`) or fetched by the phone (`handed`). */
export type Step = "received" | "model" | "typed" | "reply" | "voiced" | "handed";
export interface Turn {
  at: number;
  who: TurnKind;
  text: string;
  ms?: number;
}
export interface CallJournal {
  call: string;
  /** The call's target: a repo's root (its orchestrator) or an agent's pane. */
  target: string;
  at: number;
  turns: Turn[];
}

const fileOf = (stateDir: string, call: string) => join(stateDir, JOURNAL_DIR, `${call.replace(/[^\w.-]/g, "_")}.jsonl`);
const append = (stateDir: string, call: string, rec: object) => {
  try {
    appendFileSync(fileOf(stateDir, call), JSON.stringify(rec) + "\n", { mode: 0o600 });
  } catch {} // a journal that cannot be written never breaks the call
};

function prune(dir: string, now: number): string[] {
  const kept: string[] = [];
  for (const f of readdirSync(dir)) {
    try {
      if (now - statSync(join(dir, f)).mtimeMs > JOURNAL_MS) rmSync(join(dir, f), { force: true });
      else kept.push(f);
    } catch {}
  }
  return kept;
}

export function startJournal(stateDir: string, call: string, target: string, now: number): void {
  const dir = join(stateDir, JOURNAL_DIR);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    prune(dir, now);
  } catch {}
  append(stateDir, call, { at: now, target });
}

export function journal(stateDir: string, call: string, turn: Turn): void {
  if (turn.text.trim()) append(stateDir, call, { ...turn, text: turn.text.trim() });
}

/** The newest calls, all of them or one target's; each in the order things were said. */
export function readJournals(stateDir: string, now: number, target?: string): CallJournal[] {
  const dir = join(stateDir, JOURNAL_DIR);
  let files: string[];
  try {
    files = prune(dir, now);
  } catch {
    return [];
  }
  const out: CallJournal[] = [];
  for (const f of files) {
    let lines: Record<string, unknown>[];
    try {
      lines = readFileSync(join(dir, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    } catch {
      continue;
    }
    const head = lines[0] as { at?: number; target?: string } | undefined;
    if (!head?.target || (target && head.target !== target)) continue;
    const turns = (lines.slice(1) as unknown as Turn[]).sort((a, b) => a.at - b.at);
    out.push({ call: f.replace(/\.jsonl$/, ""), target: head.target, at: head.at ?? 0, turns });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, LISTED);
}
