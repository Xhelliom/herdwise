import { markLive } from "./connection-health";
import { GET_TIMEOUT_MS, withTimeout } from "./api";

// Pictures on a slow phone line. Whatever is sent to the phone queues on the one connection the polls use:
// 6 MB of originals at 700 kbit/s kept every poll past its 10 s deadline, and the app said "reconnecting"
// over a line that was working. So: one picture at a time, and a big one in pieces small enough that a poll
// waits behind one of them, never behind the file.

const waiting: { run: () => void }[] = [];
let active: { run: () => void } | null = null;
/** A picture the line swallowed (no load, no error) gives its place up after this. */
const TURN_MS = 20_000;

function next(): void {
  active = waiting.shift() ?? null;
  const mine = active;
  if (!mine) return;
  setTimeout(() => active === mine && next(), TURN_MS);
  mine.run();
}

/** Run `run` when no other picture is loading. Returns the release: call it when done, or to leave the queue. */
export function takeTurn(run: () => void): () => void {
  const me = { run };
  waiting.push(me);
  if (!active) next();
  return () => {
    const i = waiting.indexOf(me);
    if (i >= 0) waiting.splice(i, 1);
    else if (active === me) next();
  };
}

const FIRST_PIECE = 64 * 1024;
const MAX_PIECE = 1024 * 1024;
/** What a piece should take: long enough to be worth a round trip, short enough for a poll to wait behind. */
const PIECE_MS = 700;
const RETRY_DELAYS_MS = [700, 2000, 5000];

/** The file by `Range` pieces, one after the other, sized to the line; a failed piece is asked again, not the file. */
export async function fetchInPieces(url: string, signal: AbortSignal): Promise<Blob> {
  let parts: ArrayBuffer[] = [];
  let offset = 0;
  let size = FIRST_PIECE;
  let etag: string | null = null;
  let failures = 0;
  for (;;) {
    const since = Date.now();
    let res: Response;
    let part: ArrayBuffer;
    try {
      res = await fetch(url, { headers: { range: `bytes=${offset}-${offset + size - 1}` }, signal: withTimeout(signal, GET_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`${url} → ${res.status}`);
      part = await res.arrayBuffer();
    } catch (e) {
      const delay = RETRY_DELAYS_MS[failures++];
      if (signal.aborted || delay === undefined) throw e;
      size = FIRST_PIECE;
      await new Promise((r) => setTimeout(r, delay));
      if (signal.aborted) throw e;
      continue;
    }
    failures = 0;
    markLive();
    const type = res.headers.get("content-type") ?? "";
    if (res.status !== 206) return new Blob([part], { type }); // a server without ranges sent it all
    const tag = res.headers.get("etag");
    if (offset > 0 && tag !== etag) {
      // Rewritten meanwhile: never join two versions.
      parts = [];
      offset = 0;
      etag = null;
      continue;
    }
    etag = tag;
    parts.push(part);
    offset += part.byteLength;
    const total = Number(res.headers.get("content-range")?.split("/")[1]);
    if (part.byteLength === 0 || !(offset < total)) return new Blob(parts, { type });
    const took = Date.now() - since;
    if (took < PIECE_MS / 2) size = Math.min(size * 2, MAX_PIECE);
    else if (took > PIECE_MS) size = Math.max(size / 2, FIRST_PIECE / 4);
  }
}
