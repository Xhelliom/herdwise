import { useEffect, useRef, useState, type RefObject } from "react";

import { galleryImageUrl } from "@/lib/api";
import { fetchInPieces, takeTurn } from "@/lib/image-pieces";
import { imageName } from "@/lib/lightbox";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";

// The one <img> every gallery surface uses — the transcript thumbnail, the grid tile, the viewer's
// pane. It exists for a single behaviour that none of them can have on their own: RETRY.
//
// A scratchpad is live, agent-written state, so a request can legitimately lose a race with the
// writer — the file is half-written when it's asked for, or lands a beat after the transcript that
// names it. The browser then paints the broken-image state and NEVER asks again, so the picture
// stayed broken until a full page reload even though the bytes had been sitting on disk for minutes.
// Falling back to alt text is right for a file that's genuinely gone (a swept /tmp); it was wrong as
// the answer to "not yet".
//
// So: re-request on error, a few times, backing off. The attempt number rides in the query string
// because re-setting an identical src is a no-op — the browser reuses the failed entry rather than
// going back to the network. The bridge only ever reads `p`, so the extra param is inert there.

/** Where the bytes live: a `data:` URL or a bridge URL is already the source; anything else is a scratchpad path. */
export function imageSrc(path: string, url?: string): string {
  return path.startsWith("data:") || path.startsWith("/api/") ? path : (url ?? galleryImageUrl(path));
}

/** Waits before each re-request. Length = how many retries; then the alt text stands. */
const RETRY_DELAYS_MS = [700, 2000, 5000];

export function GalleryImg({
  path,
  className,
  alt,
  url,
}: {
  /** Absolute path of the image, as the gallery route spells it — or a `data:` URL, used as-is. */
  path: string;
  className?: string;
  /** Defaults to the filename — what the browser shows if every attempt fails. */
  alt?: string;
  /**
   * Overrides the source URL. The gallery's own surfaces leave this off and get the scratchpad
   * endpoint; the session-artifact reader passes its confined worktree-artifact URL, which the
   * bridge resolves against the CARD's root instead. A `data:` URL always wins over either.
   */
  url?: string;
}) {
  const t = useT();
  const [attempt, setAttempt] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A new path is a different picture: drop any pending retry and start its attempts from scratch.
  useEffect(() => {
    setAttempt(0);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [path]);

  // A `data:` URL (a screenshot a tool returned inline) IS the bytes: no file, no writer to race, so
  // its failure is final.
  const inline = path.startsWith("data:");
  const src = imageSrc(path, url);
  return (
    <img
      src={attempt === 0 ? src : `${src}${src.includes("?") ? "&" : "?"}retry=${attempt}`}
      alt={alt ?? imageName(path) ?? t("gallery.imageAlt")}
      // Only ever loads what's on screen — these are full-size renders over a phone link.
      loading="lazy"
      className={className}
      onError={() => {
        const delay = inline ? undefined : RETRY_DELAYS_MS[attempt];
        if (delay === undefined) return; // out of attempts — the alt text is the answer now
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setAttempt((a) => a + 1), delay);
      }}
    />
  );
}

/** A scratchpad picture, which the bridge can reduce; an inline or a card's one is already its own source. */
const isScratch = (path: string) => !path.startsWith("data:") && !path.startsWith("/api/");

/** True once the element is on screen or close to it, false again when it leaves. */
function useNear(ref: RefObject<HTMLElement | null>, on: boolean): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver !== "function");
  useEffect(() => {
    if (!on || !ref.current || typeof IntersectionObserver !== "function") return;
    // `scrollMargin` is the one that reaches inside a scrolling list; a browser without it loads at the edge.
    const options = { rootMargin: "300px", scrollMargin: "300px" } as IntersectionObserverInit;
    const io = new IntersectionObserver((entries) => setNear(entries.at(-1)!.isIntersecting), options);
    io.observe(ref.current);
    return () => io.disconnect();
  }, [ref, on]);
  return near;
}

/**
 * A picture of the conversation: the reduced version, asked only near the screen and one at a time — five
 * originals at once filled a phone's line, and the poll waiting behind them read as a lost connection.
 */
export function GalleryThumb(props: { path: string; className?: string; alt?: string }) {
  return isScratch(props.path) ? <QueuedThumb key={props.path} {...props} /> : <GalleryImg {...props} />;
}

function QueuedThumb({ path, className, alt }: { path: string; className?: string; alt?: string }) {
  const ref = useRef<HTMLImageElement>(null);
  const [turn, setTurn] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState(false);
  const release = useRef<(() => void) | null>(null);
  const near = useNear(ref, !turn);
  // Its turn once come is kept (scrolling away must not cut a download); a place in the queue is not.
  useEffect(() => {
    if (!near || turn) return;
    let started = false;
    const leave = takeTurn(() => {
      started = true;
      setTurn(true);
    });
    release.current = leave;
    return () => {
      if (!started) leave();
    };
  }, [near, turn]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      release.current?.();
      clearTimeout(timer.current);
    },
    [],
  );
  return (
    <img
      ref={ref}
      src={turn ? `${galleryImageUrl(path)}&thumb=1${attempt ? `&retry=${attempt}` : ""}` : undefined}
      alt={alt ?? imageName(path) ?? ""}
      // Room kept while it waits, or five empty pictures would all count as near.
      className={cn(className, !settled && "min-h-24 min-w-24")}
      onLoad={() => {
        release.current?.();
        setSettled(true);
      }}
      onError={() => {
        release.current?.();
        const delay = RETRY_DELAYS_MS[attempt];
        if (delay === undefined) return setSettled(true); // out of attempts: the alt text stands
        timer.current = setTimeout(() => setAttempt(attempt + 1), delay);
      }}
    />
  );
}

/** The viewer's picture: the reduced one at once, then the original — only for the one being looked at. */
export function GalleryFull({ path, className, current }: { path: string; className?: string; current: boolean }) {
  const [full, setFull] = useState<string | null>(null);
  const wanted = current && full === null && isScratch(path);
  useEffect(() => {
    if (!wanted) return;
    const ac = new AbortController();
    fetchInPieces(galleryImageUrl(path), ac.signal)
      .then(asDataUrl)
      .then((url) => !ac.signal.aborted && setFull(url), () => {}); // the reduced one stays
    return () => ac.abort();
  }, [path, wanted]);
  return full ? <img src={full} alt={imageName(path) ?? ""} className={className} /> : <GalleryThumb path={path} className={className} />;
}

/** `data:`, not `blob:`: the page's CSP allows no blob image. */
const asDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
