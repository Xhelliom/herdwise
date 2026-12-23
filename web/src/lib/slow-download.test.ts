import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { conditionalGet, GET_TIMEOUT_MS } from "./api";
import { __resetConnectionHealth, effectiveAnchor } from "./connection-health";
import { fetchInPieces } from "./image-pieces";

// A phone line that is slow but alive: bytes keep arriving, for longer than the request's deadline.

beforeEach(() => {
  vi.useFakeTimers();
  __resetConnectionHealth();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A body sent as `parts`, one every `gapMs`; it fails when the request's signal aborts. */
function drip(parts: string[], gapMs: number) {
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) =>
    Promise.resolve(
      new Response(
        new ReadableStream({
          start(c) {
            init.signal!.addEventListener("abort", () => c.error(init.signal!.reason));
            parts.forEach((p, i) =>
              setTimeout(() => {
                if (init.signal!.aborted) return;
                c.enqueue(new TextEncoder().encode(p));
                if (i === parts.length - 1) c.close();
              }, gapMs * (i + 1)),
            );
          },
        }),
      ),
    ),
  );
}

describe("a long download on a slow line", () => {
  it("finishes past the deadline as long as bytes arrive, and counts as a live connection", async () => {
    drip(['{"a":', "1", ",", '"b":', "2}"], 4_000);
    const start = Date.now();
    const got = conditionalGet<unknown>("/api/slow");
    await vi.advanceTimersByTimeAsync(16_000);
    expect(effectiveAnchor() - start).toBeGreaterThanOrEqual(15_900); // the bar's 4 s never elapse
    await vi.advanceTimersByTimeAsync(4_000);
    expect(await got).toEqual({ a: 1, b: 2 });
  });

  it("still gives up on a line gone silent", async () => {
    drip(["{", "}"], 60_000);
    const got = conditionalGet("/api/dead").catch((e: Error) => e.name);
    await vi.advanceTimersByTimeAsync(GET_TIMEOUT_MS + 1);
    expect(await got).toBe("TimeoutError");
  });

  it("still stops when its caller aborts", async () => {
    drip(["{", "}"], 5_000);
    const ac = new AbortController();
    const got = conditionalGet("/api/left", ac.signal).catch((e: Error) => e.name);
    ac.abort();
    expect(await got).toBe("AbortError");
  });
});

describe("fetchInPieces", () => {
  const bytes = Uint8Array.from({ length: 300_000 }, (_, i) => i % 251);
  /** A server with ranges; `fail` names the request (0-based) that dies. */
  function ranged(fail = -1, etagOf = (_n: number) => '"a"') {
    const asked: string[] = [];
    vi.stubGlobal("fetch", (_url: string, init: { headers: { range: string } }) => {
      const n = asked.push(init.headers.range) - 1;
      if (n === fail) return Promise.reject(new TypeError("network"));
      const [from, to] = /(\d+)-(\d+)/.exec(init.headers.range)!.slice(1).map(Number) as [number, number];
      const part = bytes.slice(from, to + 1);
      return Promise.resolve(
        new Response(part, { status: 206, headers: { "content-type": "image/png", etag: etagOf(n), "content-range": `bytes ${from}-${from + part.length - 1}/${bytes.length}` } }),
      );
    });
    return asked;
  }
  const read = (b: Blob) =>
    new Promise<string>((done) => {
      const r = new FileReader();
      r.onload = () => done(r.result as string);
      r.readAsDataURL(b);
      void vi.advanceTimersByTimeAsync(1_000);
    }).then((url) => url.split(",")[1]);
  const whole = Buffer.from(bytes).toString("base64");

  it("asks one small piece at a time and joins them", async () => {
    const asked = ranged();
    const blob = await fetchInPieces("/img", new AbortController().signal);
    expect(asked.length).toBeGreaterThan(1);
    expect(asked[0]).toBe("bytes=0-65535");
    expect(blob.type).toBe("image/png");
    expect(await read(blob)).toBe(whole);
  });

  it("resumes at the piece that failed, never from zero", async () => {
    const asked = ranged(1);
    const got = fetchInPieces("/img", new AbortController().signal);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await read(await got)).toBe(whole);
    expect(asked.filter((r) => r.startsWith("bytes=0-"))).toHaveLength(1);
  });

  it("starts over when the file changed under it, so two versions are never joined", async () => {
    const asked = ranged(-1, (n) => (n === 0 ? '"old"' : '"new"'));
    expect(await read(await fetchInPieces("/img", new AbortController().signal))).toBe(whole);
    expect(asked.filter((r) => r.startsWith("bytes=0-"))).toHaveLength(2);
  });

  it("takes the whole file from a server without ranges", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(bytes, { status: 200 })));
    expect(await read(await fetchInPieces("/img", new AbortController().signal))).toBe(whole);
  });
});
