// The shared board's sync consumer (ADR 0048 §3, lot 3): hung off `engine.onUpdate` like
// ContextTracker, NO timer of its own. It throttles itself per shared repo: one git operation in
// flight, a fetch at most every FETCH_EVERY_MS, a send on the tick after a local write at most every
// SEND_EVERY_MS. The plumbing is git.ts's; the projection is db.ts's; this only decides when.

import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";

import { writeSafetyBackup } from "./backup.ts";
import { PANE_HEADER, type BoardContext } from "./board-routes.ts";
import { claimHolder, claimReason, setClaimer, takeOver, type ClaimResult } from "./claim.ts";
import type { BoardDb, JournalEntry } from "./db.ts";
import {
  forgetJournal,
  gitRemotes,
  gitUserEmail,
  journalBranchOn,
  journalWasShared,
  ownJournal,
  receiveJournal,
  sendJournal,
  type JournalFailure,
  type JournalRead,
} from "./git.ts";
import { HISTORY_REFUSAL, isHistoryChoice, journalMoves, noteJournalRemote, publishJournal, setJournalAside, type HistoryChoice } from "./journal-move.ts";
import type { Hlc } from "./journal.ts";
import { peopleOnDefaultBranch, type Person } from "./people.ts";
import { PUBLIC_REFUSAL, visibilityProbe } from "./remote-visibility.ts";
import type { EngineSnapshot } from "./state-engine.ts";

export const FETCH_EVERY_MS = 60_000;
export const SEND_EVERY_MS = 10_000;

/** One shared repo's sync state. In memory only: runtime state, never persisted. */
export interface RepoSync {
  busy: boolean;
  lastFetch: number;
  lastSend: number;
  /** A push was rejected (non-fast-forward): fetch, unite and send again on the next tick. */
  refetch: boolean;
  /** The remote was unreachable: nothing is sent until a fetch gets through again. */
  offline: boolean;
  /** The remote answered that this pair has no access any more, or that the repository is gone. Waits like `offline`. */
  gone: boolean;
  /** The remote refused this pair's push (rights): the repo's entity writes are refused, with this reason. */
  readOnly: string | null;
  /**
   * The remote branch was rewritten to a state that does not descend from the last one known
   * (force-push). Sends are held until the operator resends this pair's journal: a send would build
   * on the rewritten tree and drop from JOURNAL_REF the very lines the resend reads back.
   */
  rewritten: boolean;
  /** The remote has a branch of the board's name that is no board: nothing is sent until a fetch finds it gone. */
  foreign: boolean;
  /** Transition (legacy-journal.ts): the old branch is on the remote — assumed so until a fetch says. */
  legacy: boolean;
  /** Transition: the other pairs still writing to the old branch — machines to update. */
  outdated: string[];
  error: string | null;
  /** When a fetch or a push last got through — « Synchro il y a 40 s ». */
  syncedAt: number | null;
}

const fresh = (): RepoSync => ({ busy: false, lastFetch: -Infinity, lastSend: -Infinity, refetch: false, offline: false, gone: false, readOnly: null, rewritten: false, foreign: false, legacy: true, outdated: [], error: null, syncedAt: null });

/**
 * What a repo's tick does: nothing, a send, or a fetch then a send. Pure, so the throttle is tested
 * with an injected clock. A fetch always ends in a send — that is what marks the fetched lines read,
 * and how an outbox held back by `offline` or `readOnly` gets retried, at the fetch's own pace.
 */
export function plan(s: RepoSync, now: number, unsent: number): { fetch: boolean } | null {
  if (s.busy) return null;
  if (s.refetch || now - s.lastFetch >= FETCH_EVERY_MS) return { fetch: true };
  if (unsent > 0 && !s.offline && !s.gone && !s.readOnly && !s.rewritten && !s.foreign && now - s.lastSend >= SEND_EVERY_MS) return { fetch: false };
  return null;
}

/** The git half, injectable so the consumer is tested without a remote. */
export interface JournalGit {
  /** `whole`: every line of the journal, those already read included. */
  receive(repo: string, remote: string, whole?: boolean): Promise<JournalRead | JournalFailure>;
  send(repo: string, remote: string, pairId: string, outbox: JournalEntry[], message?: string): Promise<{ ok: true; pushed: boolean } | JournalFailure>;
  email(repo: string): Promise<string>;
  remotes(repo: string): Promise<string[]>;
  /** Forget what was read, so the next receive is the whole journal. */
  forget(repo: string): Promise<void>;
  /** Whether `remote` is another one than the local journal's; `share`: the remote shared on now (ADR 0092). */
  moves(repo: string, remote: string, share: string | null): Promise<boolean>;
  /** Note `remote` as the local journal's. */
  note(repo: string, remote: string): Promise<void>;
  /** Keep the old remote's history out of every send; returns how to put it back. */
  setAside(repo: string): Promise<() => Promise<void>>;
  /** Create the remote's branch from the last known state, commits included. */
  publish(repo: string, remote: string): Promise<{ ok: true } | JournalFailure>;
  /** Every line this pair wrote, read back from its own journal ref. */
  own(repo: string, pairId: string): Promise<JournalEntry[]>;
  /** The repo's `.herdwise/people.toml` on its default branch (ADR 0064), empty when absent. */
  people(repo: string): Promise<Person[]>;
}

export const realGit: JournalGit = {
  receive: (repo, remote, whole) => receiveJournal(repo, remote, undefined, whole),
  send: (repo, remote, pairId, outbox, message) => sendJournal(repo, remote, pairId, outbox, undefined, message),
  email: (repo) => gitUserEmail(repo),
  remotes: (repo) => gitRemotes(repo),
  forget: (repo) => forgetJournal(repo),
  moves: (repo, remote, share) => journalMoves(repo, remote, share),
  note: (repo, remote) => noteJournalRemote(repo, remote),
  setAside: (repo) => setJournalAside(repo),
  publish: (repo, remote) => publishJournal(repo, remote),
  own: (repo, pairId) => ownJournal(repo, pairId),
  people: (repo) => peopleOnDefaultBranch(repo),
};

/** repo → its sync state. Module-level so the routes read it without wiring through server.ts. */
const states = new Map<string, RepoSync>();

/** A repo's sync as the project screen shows it, or null when the repo is not shared. */
export function journalStatus(
  db: BoardDb,
  path: string,
): { unsent: number; skipped: number; readOnly: string | null; offline: boolean; gone: boolean; rewritten: boolean; foreign: boolean; outdated: boolean; error: string | null } | null {
  if (!db.repoShare(path)) return null;
  const s = states.get(path) ?? fresh();
  return { unsent: db.journalUnsent(path), skipped: db.journalSkipped(path), readOnly: s.readOnly, offline: s.offline, gone: s.gone, rewritten: s.rewritten, foreign: s.foreign, outdated: s.outdated.length > 0, error: s.error };
}

/**
 * A thread's share state, or null when the repo is not shared (the thread shows nothing then):
 * `pending` the `ts` of its lines still in the outbox (« envoyé », the rest is « partagé »),
 * `retrying` when the last git operation failed and the next tick tries again.
 */
export function threadSync(db: BoardDb, repo: string, entity: string): { syncedAt: number | null; retrying: boolean; pending: number[] } | null {
  if (!db.repoShare(repo)) return null;
  const s = states.get(repo);
  return { syncedAt: s?.syncedAt ?? null, retrying: !!s?.error, pending: db.journalPendingTs(repo, entity) };
}

/** The running consumer, so the share route reaches its clock and its throttle without wiring through server.ts. */
let live: JournalSync | null = null;

export type Activation =
  | { ok: true; backup: string; existed: boolean; imported: number; pushed: boolean; error: string | null }
  | { ok: false; error: string; kind?: "backup" | "history" };

/** How many pushes a claim tries while other pairs keep moving the branch under it. */
const CLAIM_ATTEMPTS = 3;
const REWRITTEN = "the remote's herdwise-board branch was rewritten — resend this pair's journal (project settings) before launching";
const IN_FLIGHT = "a sync of this repo is in flight — try again in a moment";

export class JournalSync {
  private readonly emails = new Map<string, string>();
  /** repo → the tick or claim holding `busy`, so a claim waits for it instead of failing a launch. */
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(
    private readonly db: BoardDb,
    private readonly clock: Hlc,
    private readonly git: JournalGit = realGit,
    private readonly now: () => number = Date.now,
  ) {
    live = this;
    db.setPairId(clock.pairId);
    setClaimer((repo, cardId, force) => this.claim(repo, cardId, force));
  }

  /**
   * § 7: claim a shared card, synchronously, before it is launched. The claim is pushed first and
   * applied here only once the remote took it: the push is never forced, so it is a compare-and-swap on
   * the branch — refused, the journal is fetched, and if another pair claimed the card meanwhile the
   * launch is refused with its reason. `force` is « reprendre la main »: over another pair's claim.
   */
  async claim(repo: string, cardId: string, force = false): Promise<ClaimResult> {
    const remote = this.db.repoShare(repo);
    if (!remote) return { ok: true };
    const s = states.get(repo) ?? fresh();
    states.set(repo, s);
    while (s.busy) {
      const p = this.inflight.get(repo);
      if (!p) return { ok: false, error: IN_FLIGHT };
      await p;
    }
    if (s.rewritten) return { ok: false, error: REWRITTEN };
    s.busy = true;
    const op = this.claimLoop(repo, remote, s, cardId, force)
      .catch((err): ClaimResult => ({ ok: false, error: (s.error = (err as Error).message) }))
      .finally(() => void (s.busy = false));
    this.inflight.set(repo, op);
    return op;
  }

  private async claimLoop(repo: string, remote: string, s: RepoSync, cardId: string, force: boolean): Promise<ClaimResult> {
    const settled = (): ClaimResult | null => {
      const card = this.db.getCard(cardId);
      if (!card || card.repoPath !== repo) return { ok: false, error: "card not found" };
      const held = force ? null : claimHolder(card, this.clock.pairId);
      if (held) return { ok: false, error: claimReason(held) };
      // Already this pair's, and on the remote: an applied claim is a pushed one.
      return !force && card.claim?.pair === this.clock.pairId ? { ok: true } : null;
    };
    for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
      let done = settled();
      if (done) return done;
      // Another pair pushed first: read what it pushed, then look at the card again. In the transition,
      // read before the first push too: an old machine's claim is on the old branch, where no push of
      // ours is ever refused for it.
      if (attempt > 0 || s.legacy) {
        s.refetch = false;
        s.lastFetch = this.now();
        const r = await this.git.receive(repo, remote);
        if (!r.ok) {
          this.fail(s, r);
          return { ok: false, offline: r.kind === "unreachable" ? true : undefined, error: r.error } as ClaimResult;
        }
        const unread = await this.received(repo, remote, s, r);
        if (unread) {
          this.fail(s, unread);
          return { ok: false, offline: unread.kind === "unreachable" ? true : undefined, error: unread.error } as ClaimResult;
        }
        if (s.rewritten) return { ok: false, error: REWRITTEN };
        await this.loadPeople(repo);
        done = settled();
        if (done) return done;
      }
      if (!this.emails.has(repo)) await this.identity(repo);
      const entry = this.db.claimEntry(repo, cardId, this.clock, this.emails.get(repo)!);
      if (await this.send(repo, remote, s, `herdwise-board: ${entry.event.by} claims ${cardId}`, undefined, [entry])) {
        this.db.applyJournal(repo, [entry], this.clock);
        return { ok: true };
      }
      if (s.offline) return { ok: false, offline: true, error: s.error ?? "remote unreachable" };
      if (!s.refetch) return { ok: false, error: s.readOnly ?? s.error ?? "the claim could not be pushed" };
    }
    return { ok: false, error: "the shared board kept moving — the claim could not be pushed, try again" };
  }

  /**
   * § 6: share a repo's board on `remote`. A backup first, then the WHOLE journal is fetched: absent,
   * every local entity is imported and the orphan branch created by the « import » commit; present,
   * the projection is rebuilt from it — the journal wins on what it knows, edits made here while
   * unshared are lost (the backup keeps them) — then the entities it does not know are imported. The
   * events, reviews and comments it does not know stay here, and are not sent.
   *
   * On another remote than before, `history` must say what goes (ADR 0092): « now » starts from the board
   * as it is, the old remote's refs set aside; « all » carries them, commits included.
   */
  async activate(repo: string, remote: string, backup: () => Promise<string>, protectMain?: boolean, history?: HistoryChoice): Promise<Activation> {
    const s = states.get(repo) ?? fresh();
    if (s.busy) return { ok: false, error: IN_FLIGHT };
    if (!(await this.git.remotes(repo)).includes(remote)) return { ok: false, error: `no remote named ${remote} in this repo` };
    states.set(repo, s);
    s.busy = true;
    try {
      const moves = await this.git.moves(repo, remote, this.db.repoShare(repo));
      if (moves && !history) return { ok: false, kind: "history", error: HISTORY_REFUSAL };
      let saved: string;
      try {
        saved = await backup();
      } catch (err) {
        // The app translates this sentence on its `kind` (share-settings.tsx), keeping the reason.
        return { ok: false, kind: "backup", error: `The backup failed, nothing was shared: ${(err as Error).message}` };
      }
      const restart = moves && history === "now";
      const putBack = restart ? await this.git.setAside(repo) : null;
      if (!restart) await this.git.forget(repo);
      const r = await this.git.receive(repo, remote);
      // Nothing is shared when the journal cannot be read: activating blind would import over it.
      if (!r.ok) {
        await putBack?.();
        return { ok: false, error: r.error };
      }
      await this.git.note(repo, remote);
      Object.assign(s, fresh(), { busy: true, lastFetch: this.now() });
      await this.identity(repo);
      const already = !!this.db.repoShare(repo);
      // Shared without a stop until now: the lines waiting for the old remote do not go to this one.
      if (restart) this.db.setRepoShare(repo, null);
      this.db.setRepoShare(repo, remote);
      // ADR 0083: a new share ticks the box unless the operator said otherwise, here or before.
      if (protectMain !== undefined) this.db.setRepoProtectMain(repo, protectMain);
      else if (!already && this.db.repoProtectMain(repo) === null) this.db.setRepoProtectMain(repo, true);
      await this.loadPeople(repo);
      this.db.rebuildJournal(repo, r.entries, this.clock);
      this.db.skipMisfiled(repo, r.misfiled ?? []);
      const imported = this.db.importJournal(repo);
      // « Mon profil » saved before the share: the table is not a SHARED entity, so it is queued here.
      this.db.queueOwnProfile(repo);
      if (moves && r.absent) {
        const p = await this.git.publish(repo, remote);
        if (!p.ok) this.fail(s, p);
      }
      const pushed = await this.send(repo, remote, s, `herdwise-board: import of ${imported} entities from ${this.clock.pairId}`);
      return { ok: true, backup: saved, existed: r.entries.length > 0 && !r.absent, imported, pushed, error: s.error };
    } finally {
      s.busy = false;
    }
  }

  /** § 6: stop sharing. The outbox is dropped (returned: « N changements ne partiront pas »); the remote branch is not touched. */
  deactivate(repo: string): number {
    const dropped = this.db.journalUnsent(repo);
    this.db.setRepoShare(repo, null);
    // One in flight still writes the local refs: kept busy, so an activation elsewhere waits for it.
    if (!states.get(repo)?.busy) states.delete(repo);
    return dropped;
  }

  /**
   * « Renvoyer mon journal » — the operator's repair once the remote branch was force-pushed to an
   * older state: every line this pair ever wrote is read back from its own journal ref and sent again
   * with the outbox, after a fetch. Never forced, and idempotent: a line already on the remote is not
   * added twice. It also releases the sends a detected rewrite held.
   */
  async resend(repo: string): Promise<{ ok: true; lines: number } | { ok: false; error: string }> {
    const remote = this.db.repoShare(repo);
    if (!remote) return { ok: false, error: "this repo's board is not shared" };
    const s = states.get(repo) ?? fresh();
    if (s.busy) return { ok: false, error: "a sync of this repo is in flight — try again in a moment" };
    states.set(repo, s);
    s.busy = true;
    try {
      const own = await this.git.own(repo, this.clock.pairId);
      await this.run(repo, remote, s, true, own);
      return s.error ? { ok: false, error: s.error } : { ok: true, lines: own.length };
    } catch (err) {
      return { ok: false, error: (s.error = (err as Error).message) };
    } finally {
      s.busy = false;
    }
  }

  /** One tick. Returns the operations it started, so a test can await them; the hook does not. */
  update(snap: EngineSnapshot): Promise<void> {
    if (snap.bridge === "disconnected") return Promise.resolve();
    const ops: Promise<void>[] = [];
    for (const { path, remote } of this.db.sharedRepos()) {
      const s = states.get(path) ?? fresh();
      states.set(path, s);
      const p = plan(s, this.now(), this.db.journalUnsent(path));
      if (!p) continue;
      s.busy = true;
      const op = this.run(path, remote, s, p.fetch)
        .catch((err) => void (s.error = (err as Error).message))
        .finally(() => void (s.busy = false));
      this.inflight.set(path, op);
      ops.push(op);
    }
    return Promise.all(ops).then(() => {});
  }

  private async run(repo: string, remote: string, s: RepoSync, fetch: boolean, own?: JournalEntry[]): Promise<void> {
    const t = this.now();
    if (fetch) {
      s.lastFetch = t;
      s.refetch = false;
      const r = await this.git.receive(repo, remote);
      if (!r.ok) return this.fail(s, r);
      s.offline = s.gone = false;
      s.syncedAt = this.now();
      // Unshared while the fetch was out: what it brought is no longer this repo's to apply.
      if (this.db.repoShare(repo) !== remote) return;
      const unread = await this.received(repo, remote, s, r);
      if (unread) return this.fail(s, unread);
      await this.loadPeople(repo);
    }
    if (s.rewritten && !own) return;
    await this.send(repo, remote, s, undefined, own);
  }

  /**
   * Take in what a fetch brought: its lines, and what it says of the remote. Applied even when empty: a
   * line set aside may be due. A board that took in a date too far ahead before that was refused is
   * rebuilt here, before anything is sent (ADR 0091); a failure of that second read is returned.
   */
  private async received(repo: string, remote: string, s: RepoSync, r: JournalRead): Promise<JournalFailure | null> {
    if (r.rewritten) s.rewritten = true;
    s.gone = false;
    s.foreign = false;
    s.legacy = !!r.legacy;
    s.outdated = (r.legacy?.outdated ?? []).filter((p) => p !== this.clock.pairId);
    this.noteDoubleClaims(s, r.entries);
    this.db.applyJournal(repo, r.entries, this.clock);
    this.db.skipMisfiled(repo, r.misfiled ?? []);
    if (s.rewritten || !this.db.journalAhead(repo, this.clock)) return null;
    const all = await this.git.receive(repo, remote, true);
    if (!all.ok) return all;
    if (this.db.repoShare(repo) !== remote) return null;
    this.db.rebuildJournal(repo, all.entries, this.clock);
    this.db.skipMisfiled(repo, all.misfiled ?? []);
    return null;
  }

  /**
   * Transition (ADR 0080): an old machine does not see this pair's claims, so it may launch a card
   * already launched here. Written once on the card, which the bell tells.
   */
  private noteDoubleClaims(s: RepoSync, entries: JournalEntry[]): void {
    for (const { entity, event } of entries) {
      if (event.type !== "card.claimed" || !s.outdated.includes(String(event.fields.pair)) || event.hlc > this.clock.horizon) continue;
      const card = this.db.getCard(entity.slice("cards/".length));
      if (card?.claim?.pair !== this.clock.pairId || card.status === "done" || card.status === "archived") continue;
      const told = this.db.listEventsOf(card.id, ["card.double_launch"]).some((e) => (e.payload as { claim?: unknown } | null)?.claim === event.hlc);
      if (!told) this.db.recordEvent(card.id, "card.double_launch", { by: event.by, claim: event.hlc });
    }
  }

  /** The repo's `.herdwise/people.toml` roster (ADR 0064), on every fetch. A failed read keeps the last one and never stops the sync. */
  private async loadPeople(repo: string): Promise<void> {
    const people = await this.git.people(repo).catch(() => null);
    if (people) this.db.setRepoPeople(repo, people);
  }

  /** This clone's git identity, read once: the `by` of its lines (the pair id when unset) and its cards' `createdBy`. */
  private async identity(repo: string): Promise<void> {
    const email = await this.git.email(repo);
    this.db.setPeerIdentity(repo, email);
    this.emails.set(repo, email || this.clock.pairId);
  }

  /** Push the outbox; true when a commit went out. A failure is recorded on `s` for plan() to pace. */
  private async send(repo: string, remote: string, s: RepoSync, message?: string, own?: JournalEntry[], claim: JournalEntry[] = []): Promise<boolean> {
    s.lastSend = this.now();
    if (!this.emails.has(repo)) await this.identity(repo);
    const outbox = this.db.journalOutbox(repo, this.clock, this.emails.get(repo)!);
    const r = await this.git.send(repo, remote, this.clock.pairId, [...(own ?? []), ...outbox, ...claim], message);
    if (!r.ok) {
      this.fail(s, r);
      return false;
    }
    if (outbox.length > 0) this.db.dropJournalOutbox(repo, outbox.at(-1)!.seq);
    s.syncedAt = this.now();
    s.offline = s.gone = false;
    s.readOnly = null;
    if (own) s.rewritten = false;
    s.error = null;
    return r.pushed;
  }

  private fail(s: RepoSync, f: JournalFailure): void {
    s.error = f.error;
    // No retry loop: each case waits for a later tick, which plan() paces.
    if (f.kind === "rejected") s.refetch = true;
    else if (f.kind === "unreachable") Object.assign(s, { offline: true, gone: false });
    else if (f.kind === "gone") Object.assign(s, { gone: true, offline: false });
    else if (f.kind === "foreign") s.foreign = true;
    else if (f.kind === "denied") s.readOnly = `read-only: the remote refused this pair's push — ${f.error}`;
  }
}

/** {@link JournalSync.activate} on the running consumer, for joining a project (project-join.ts), which asks for the same agreements first. */
export async function activateShare(repo: string, remote: string, backup: () => Promise<string>, history?: HistoryChoice): Promise<Activation> {
  return live ? live.activate(repo, remote, backup, undefined, history) : { ok: false, error: "the journal sync is not running" };
}

const ENTITY_PATH = /^\/api\/(cards|phases|runs)\/([^/]+)(\/deliverables)?/;

/**
 * Why a write request must be refused because it touches a read-only shared repo, or null. Reads the
 * repo from the entity in the path, `?repo=` and the body's `repoPath` / `cardId(s)` / `phaseId` —
 * every way a board write names its repo.
 */
// shortcut: a new write route naming its repo some other way slips through; test it here when one is added.
export async function readOnlyRefusal(pathname: string, req: Request, db: BoardDb): Promise<string | null> {
  if (req.method === "GET" || req.method === "HEAD" || ![...states.values()].some((s) => s.readOnly)) return null;
  const repos = new Set<string | null | undefined>();
  const m = ENTITY_PATH.exec(pathname);
  // A deliverable is the card's local store, not a journaled entity.
  if (m && !m[3]) repos.add(m[1] === "cards" ? db.getCard(m[2]!)?.repoPath : m[1] === "phases" ? db.getPhase(m[2]!)?.repoPath : db.getRun(m[2]!)?.repoPath);
  repos.add(new URL(req.url).searchParams.get("repo"));
  const body: unknown = await req.clone().json().catch(() => null);
  if (body && typeof body === "object") {
    const b = body as Record<string, unknown>;
    if (typeof b.repoPath === "string") repos.add(b.repoPath);
    if (typeof b.phaseId === "string") repos.add(db.getPhase(b.phaseId)?.repoPath);
    for (const id of [b.cardId, ...(Array.isArray(b.cardIds) ? b.cardIds : [])]) if (typeof id === "string") repos.add(db.getCard(id)?.repoPath);
  }
  // An unshared repo is never read-only, whatever a past push said.
  for (const r of repos) if (r && states.get(r)?.readOnly && db.repoShare(r)) return states.get(r)!.readOnly;
  return null;
}

/** `/api/repos/share` — a repo's shared board (ADR 0048 §1, §6): GET its state, POST `{path, remote, history?}` to share it (`history` on another remote than before, ADR 0092), `remote: null` to stop. */
const SHARE_ROUTE = "/api/repos/share";

/**
 * The operator's gesture, and the only writer of `repo_pref.share`: refused to an agent pane (an agent
 * that could share would carry the board off to a remote nobody chose), write-gated, audited. Nothing
 * here reads the repo's own config; the remote branch is only reported (`branch`), never acted on.
 */
export async function handleShareRoute(pathname: string, req: Request, ctx: BoardContext): Promise<Response | null> {
  if (pathname === RESEND_ROUTE) return resendRoute(req, ctx);
  const claim = CLAIM_ROUTE.exec(pathname);
  if (claim) return takeOverRoute(claim[1]!, req, ctx);
  if (pathname !== SHARE_ROUTE) return null;
  if (req.method === "GET") {
    const denied = ctx.guard("read");
    if (denied) return denied;
    const url = new URL(req.url);
    const repo = url.searchParams.get("repo");
    if (!repo || !isAbsolute(repo) || !existsSync(join(repo, ".git"))) return ctx.text("repo must be the root of a repository", 400);
    const share = ctx.db.repoShare(repo);
    const remotes = await gitRemotes(repo);
    const asked = url.searchParams.get("remote") ?? share ?? (remotes.includes("origin") ? "origin" : remotes[0]);
    return ctx.json({
      share,
      remotes,
      remote: asked ?? null,
      // On demand only (the settings fold opens): one ls-remote and one gh read, never on the poll.
      visibility: asked && remotes.includes(asked) ? await visibilityProbe.ask(repo, asked) : null,
      branch: asked && remotes.includes(asked) ? await journalBranchOn(repo, asked) : null,
      wasShared: await journalWasShared(repo),
      // ADR 0092: sharing on `remote` leaves another one, so the gesture must say what goes.
      moves: asked && remotes.includes(asked) ? await journalMoves(repo, asked, share) : false,
      identity: await gitUserEmail(repo),
      sync: journalStatus(ctx.db, repo),
    });
  }
  if (req.method !== "POST") return ctx.text("method not allowed", 405);
  if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("sharing the board is the operator's setting — an agent pane may not change it", 403);
  const denied = ctx.guard("write");
  if (denied) return denied;
  const body: unknown = await req.json().catch(() => null);
  const { path, remote, protectMain, acceptPublic, history } = (body ?? {}) as { path?: unknown; remote?: unknown; protectMain?: unknown; acceptPublic?: unknown; history?: unknown };
  if (typeof path !== "string" || !isAbsolute(path) || !existsSync(join(path, ".git"))) return ctx.text("path must be the root of a repository", 400);
  if (remote !== null && typeof remote !== "string") return ctx.text("remote must be a remote name or null", 400);
  if (history !== undefined && !isHistoryChoice(history)) return ctx.text('history must be "now" or "all"', 400);
  if (!live) return ctx.json({ ok: false, error: "the journal sync is not running", kind: "disabled" }, 503);
  if (remote === null) {
    const share = ctx.db.repoShare(path);
    if (share) await noteJournalRemote(path, share, true); // a share older than the note: sharing there again asks nothing
    const dropped = live.deactivate(path);
    ctx.audit.record({ action: "repo.share", session: ctx.session, device: ctx.device, detail: { path, remote: null, dropped } });
    return ctx.json({ ok: true, dropped });
  }
  if (acceptPublic !== true && (await gitRemotes(path)).includes(remote) && (await visibilityProbe.ask(path, remote)) === "public") {
    return ctx.json({ ok: false, error: PUBLIC_REFUSAL, kind: "public" }, 409);
  }
  // Tables only: an activation writes the database and, at most, adds thread images; it overwrites no file.
  const r = await live.activate(path, remote, () => writeSafetyBackup(ctx.db, ctx.cfg.stateDir, Date.now(), true), typeof protectMain === "boolean" ? protectMain : undefined, history);
  ctx.audit.record({ action: "repo.share", session: ctx.session, device: ctx.device, detail: { path, remote, history, ok: r.ok } });
  return ctx.json(r, r.ok ? 200 : 409);
}

/** `/api/repos/share/resend` — POST `{path}`: « Renvoyer mon journal » (ADR 0048 §3). */
const RESEND_ROUTE = "/api/repos/share/resend";

/** The operator's repair, refused to an agent pane like the share switch: it pushes to the remote. */
async function resendRoute(req: Request, ctx: BoardContext): Promise<Response> {
  if (req.method !== "POST") return ctx.text("method not allowed", 405);
  if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("resending the journal is the operator's gesture — an agent pane may not", 403);
  const denied = ctx.guard("write");
  if (denied) return denied;
  const { path } = ((await req.json().catch(() => null)) ?? {}) as { path?: unknown };
  if (typeof path !== "string" || !isAbsolute(path) || !existsSync(join(path, ".git"))) return ctx.text("path must be the root of a repository", 400);
  if (!live) return ctx.json({ ok: false, error: "the journal sync is not running", kind: "disabled" }, 503);
  const r = await live.resend(path);
  ctx.audit.record({ action: "repo.share.resend", session: ctx.session, device: ctx.device, detail: { path, ...r } });
  return ctx.json(r, r.ok ? 200 : 409);
}

/** `/api/cards/<id>/claim` — POST: « reprendre la main » on a shared card another pair claimed (ADR 0048 §7). */
const CLAIM_ROUTE = /^\/api\/cards\/([^/]+)\/claim$/;

/** The operator's gesture, confirmed in the UI and refused to an agent pane: an agent must not take a card from another pair. */
async function takeOverRoute(id: string, req: Request, ctx: BoardContext): Promise<Response> {
  if (req.method !== "POST") return ctx.text("method not allowed", 405);
  if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("taking a card back is the operator's gesture — an agent pane may not", 403);
  const denied = ctx.guard("write");
  if (denied) return denied;
  const card = ctx.db.getCard(id);
  if (!card) return ctx.text("card not found", 404);
  const previous = card.claim;
  const r = await takeOver(card);
  ctx.audit.record({ action: "card.claim", session: ctx.session, device: ctx.device, detail: { cardId: id, from: previous?.by ?? null, ok: r.ok } });
  return ctx.json(r.ok ? { ok: true } : { ok: false, error: r.error, kind: "claimed" }, r.ok ? 200 : 409);
}
