import { useEffect, useSyncExternalStore } from "react";

import { fetchUsage, type ProviderUsage, type UsageLimit } from "@/lib/board";
import { addTickPull } from "@/lib/tick";

// The quota reading, shared by the menu and the home: one request, kept in the browser so it shows at
// once on the next opening. Re-read on the poll tick once it is older than STALE_MS.

const KEY = "herdwise:usage"; // a cache, not a preference: outside the backup's `collie:` prefix
export const STALE_MS = 15 * 60_000;
const RETRY_MS = 60_000;
export const CRITICAL = 85;
export const tone = (pct: number) => (pct >= CRITICAL ? "blocked" : pct >= 70 ? "working" : "done");
export const shortLabel = (label: string) => label.replace(/^Current\s+/i, "");

/** The figure to show: the week over all models, unless another limit is at CRITICAL or more AND higher. */
export function readQuota(p: ProviderUsage, now = Date.now()) {
  const week = p.limits.find((l) => /all models/i.test(l.label));
  const highest = p.limits.reduce<UsageLimit | undefined>((hi, l) => (!hi || l.percent > hi.percent ? l : hi), undefined);
  const limit = week && !(highest && highest.percent >= CRITICAL && highest.percent > week.percent) ? week : highest;
  const d = limit?.day;
  return {
    limit,
    named: limit !== week,
    percent: limit?.percent ?? 0,
    day: d && d.of > 0 ? { n: d.n, of: d.of, at: Math.round(Math.min(d.n / d.of, 1) * 100) } : null,
    stale: now - p.checkedAt > STALE_MS,
  };
}

function isReading(p: ProviderUsage): boolean {
  return (
    typeof p?.id === "string" &&
    typeof p.label === "string" &&
    typeof p.checkedAt === "number" &&
    Array.isArray(p.limits) &&
    p.limits.every((l) => typeof l?.label === "string" && typeof l.percent === "number")
  );
}

function kept(): ProviderUsage[] | null {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return Array.isArray(v) && v.length > 0 && v.every(isReading) ? (v as ProviderUsage[]) : null;
  } catch {
    return null;
  }
}

/** `providers` is null until there is something to say: nothing kept and the bridge not heard yet. */
let state: { providers: ProviderUsage[] | null; busy: boolean } = { providers: kept(), busy: false };
const listeners = new Set<() => void>();
let inflight: Promise<(() => void) | undefined> | null = null;
let latest = 0;
let askedAt = 0;

function set(next: Partial<typeof state>): void {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

/** Fetches, and returns how to show it (the tick's contract). A read already in flight is joined. */
function pull(refresh: boolean): Promise<(() => void) | undefined> {
  if (inflight && !refresh) return inflight;
  const seq = ++latest;
  askedAt = Date.now();
  const run = fetchUsage(refresh).then(
    (r) => () => {
      if (seq !== latest) return;
      const providers = r.providers ?? (r.usage ? [{ id: "claude", label: "Claude Code", ...r.usage }] : []);
      try {
        if (providers.length) localStorage.setItem(KEY, JSON.stringify(providers));
        else localStorage.removeItem(KEY);
      } catch {
        /* storage full or refused: the reading just won't survive a reload */
      }
      inflight = null;
      set({ providers, busy: false });
    },
    // Optional: a failed read leaves whatever was there.
    () => () => {
      if (seq !== latest) return;
      inflight = null;
      set({ providers: state.providers ?? [], busy: false });
    },
  );
  inflight = run;
  set({ busy: true });
  return run;
}

const show = (p: Promise<(() => void) | undefined>) => p.then((apply) => apply?.());

export const refreshUsage = () => show(pull(true));

function onTick(): Promise<(() => void) | undefined> {
  const since = Date.now() - askedAt;
  const { providers } = state;
  const due = providers?.length === 0 ? since >= STALE_MS : since >= RETRY_MS && (!providers || providers.some((p) => Date.now() - p.checkedAt > STALE_MS));
  return due ? pull(false) : Promise.resolve(undefined);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useUsage() {
  const snapshot = useSyncExternalStore(subscribe, () => state);
  useEffect(() => {
    void show(pull(false));
    return addTickPull(() => onTick()); // its own entry: the pulls are a Set
  }, []);
  return snapshot;
}

/** Tests only: forget everything and read the storage again. */
export function __resetUsage(): void {
  latest++;
  inflight = null;
  askedAt = 0;
  state = { providers: kept(), busy: false };
}
