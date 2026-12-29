// Typing the answer to an `opencode mini` dialog. Every step is confirmed on a fresh read before the
// next key: the highlighted answer can't be read (harness/opencode.ts), and an Enter on a permission
// that is not on the screen we think would grant it.

import { sendKeys, sendReply } from "./api";
import type { PromptModel, PromptOption } from "./blocks";
import { detectOpenCodeField, detectOpenCodePrompt } from "./harness/opencode";
import { entryGuard, pollUntil, type ActionResult, type Sleep } from "./harness/guard";
import { promptsEqual } from "./prompt-action";

export interface OpenCodeArgs {
  paneId: string;
  requestedLines: number;
  /** The `revision` the rendered dialog was detected against. */
  detectedRevision: number;
  session?: string;
  prompt: PromptModel;
  /** Test seam for the poll pacing. */
  sleep?: Sleep;
}

/** Send keys, then wait for the screen they open. */
async function step(args: OpenCodeArgs, key: string, arrived: () => Promise<string>): Promise<ActionResult | null> {
  const res = await sendKeys(args.paneId, [key], args.session);
  if (!res.ok) return { status: "error", error: res.error };
  return (await arrived()) === "ok" ? null : { status: "changed" };
}

const always = () => true;

const dialogBack = (args: OpenCodeArgs) => () =>
  pollUntil(args, args.prompt, detectOpenCodePrompt, (m) => promptsEqual(m, args.prompt), always);

const fieldOpen = (args: OpenCodeArgs) => () => {
  const want = args.prompt.family === "permission" ? { kind: "reason" as const } : { kind: "answer" as const, question: args.prompt.question };
  return pollUntil(args, want, detectOpenCodeField, (f) => f.kind === want.kind && (f.kind === "reason" || f.question === args.prompt.question), always);
};

async function guarded(args: OpenCodeArgs, send: () => Promise<ActionResult>): Promise<ActionResult> {
  const stale = await entryGuard(args, args.prompt, detectOpenCodePrompt, promptsEqual);
  if (stale) return stale;
  try {
    return await send();
  } catch (e) {
    return { status: "error", error: e instanceof Error ? e.message : String(e) };
  }
}

const done = (res: { ok: true } | { ok: false; error: string }): ActionResult =>
  res.ok ? { status: "sent" } : { status: "error", error: res.error };

export function submitOpenCodeOption(args: OpenCodeArgs & { option: PromptOption }): Promise<ActionResult> {
  const { keys } = args.option;
  return guarded(args, async () => {
    // An Escape before other keys only moves between the permission and its reject screen.
    let i = 0;
    for (; keys[i] === "Escape" && i < keys.length - 1; i++) {
      const stop = await step(args, "Escape", i % 2 === 0 ? fieldOpen(args) : dialogBack(args));
      if (stop) return stop;
    }
    return done(await sendKeys(args.paneId, keys.slice(i), args.session));
  });
}

/** A permission's reason (which rejects it), or a question's free answer. `text` is already sanitised. */
export function submitOpenCodeText(args: OpenCodeArgs & { text: string }): Promise<ActionResult> {
  return guarded(args, async () => {
    const stop = await step(args, args.prompt.family === "permission" ? "Escape" : String(args.prompt.freeText!.n), fieldOpen(args));
    // Forced: the agent is `blocked` on this very field.
    return stop ?? done(await sendReply(args.paneId, args.text, true, args.session, true));
  });
}
