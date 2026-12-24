// One terminal can take seconds to answer while the bridge answers everything else at once. A poll waits
// for ALL its loaders, so that one read held the whole tick, and the stall signal (use-loading-stalled)
// read it as a lost connection: the banner blinked. A poll therefore gives a pane this long, then goes on
// with what it had; the read stays in flight and the next poll picks it up. A real outage still shows: the
// snapshot's own fetch hangs or fails.

import type { PaneReadResponse } from "./types";

/** Under use-loading-stalled's 2.5 s. */
export const PANE_WAIT_MS = 1_500;

/** Past this, a kept read is an old screen (you left and came back): read again. Just over fetchPane's own timeout. */
const KEEP_MS = 12_000;

/** The reads past PANE_WAIT_MS: the next poll waits on them rather than stack another. */
const slow = new Map<string, { run: Promise<PaneReadResponse>; at: number }>();

/** `read`'s answer, its error, or null when it has not come in time. `key` names the pane and its window. */
export async function readPaneInTime(key: string, read: () => Promise<PaneReadResponse>): Promise<PaneReadResponse | null> {
  const kept = slow.get(key);
  const { run, at } = kept && Date.now() - kept.at < KEEP_MS ? kept : { run: read(), at: Date.now() };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), PANE_WAIT_MS)));
  try {
    const answer = await Promise.race([run, late]);
    if (answer) slow.delete(key);
    // Kept once settled too: a late answer, or a late 502, is the next poll's.
    else slow.set(key, { run, at });
    return answer;
  } catch (e) {
    slow.delete(key);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
