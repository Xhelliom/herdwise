// `@agent` in a card's thread wakes the card's agent with a short notice — never the comment's text:
// it reads the thread itself and answers there. Only the pair running the card's session tells it
// (the journal brings the comment from any pair). Never takes the card in hand; a card in hand waits
// for it to be given back; no agent running → the notice rides the next start's brief.
// What was told is read from the journal (`card.mention_told {upTo, agentOnly}`), so a restart neither
// repeats nor loses one. Hung off engine.onUpdate, throttled here: no timer of its own.

import type { BoardDb } from "./db.ts";
import type { Mux } from "./mux/mux.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import { COMMENT_EVENT, threadOf, type Comment } from "./comments.ts";
import { localPart } from "./people.ts";
import { terminalLine } from "./paste.ts";
import { promptAndConfirm } from "./cards.ts";
import { PROJECT_COMMENT_EVENT, projectThreadKey } from "./db.ts";
import { findOrchestrator } from "./orchestrator.ts";
import { samePath } from "./paths.ts";
import { chiefOfPane, type ChiefDb } from "./phase-chief.ts";
import { threadImageFiles, threadImagesIn } from "./thread-images.ts";

export const MENTION_TOLD_EVENT = "card.mention_told";
/** `@orchestrateur` in a project's thread: same marker, under `repo:<path>` — never journaled (no card behind the key). */
export const PROJECT_MENTION_TOLD_EVENT = "project.mention_told";
/** Agent-only notices in a row a live phase chief may still add to, with no person's message: what keeps it and the orchestrator from answering each other for ever. */
export const MAX_CHIEF_WAKES = 10;
const SCAN_MS = 5_000;
const MAX_NOTICE_IMAGES = 5;

/**
 * Cards whose start (or pipeline step) has not typed its first prompt yet: the session is open before
 * the agent is, so an `idle` there must not get the notice as its first prompt. In memory — a bridge
 * restart ends an in-flight start too. Cleared whatever the outcome: a failed prompt leaves the notice owed.
 */
const launching = new Set<string>();

export async function whileLaunching<T>(cardId: string, run: () => Promise<T>): Promise<T> {
  launching.add(cardId);
  try {
    return await run();
  } finally {
    launching.delete(cardId);
  }
}

export function isLaunching(cardId: string): boolean {
  return launching.has(cardId);
}

export interface MentionTold {
  /** The newest comment id the notice covered. */
  upTo: number;
  /** Every `@agent` it covered came from an agent — the loop guard's memory. */
  agentOnly: boolean;
}
export interface MentionDue extends MentionTold {
  from: string;
  /** The images of the messages it covers (thread-images.ts names), newest last; absent when none. */
  images?: string[];
}

/** A person, for the loop guard: written from the app. A POST with no `Origin` (curl, a script, an agent that forgot `x-herdwise-pane`) is not. */
const byPerson = (c: Comment) => c.as === "person" && !c.scripted;

/** What THIS board knows of a thread's authors: a comment may come from a peer, and the names it carries are only claims. */
export interface Authors {
  /** A person's name, by email. */
  person?(email: string): string | undefined;
  /** The title of a card of the thread's repo. */
  cardTitle?(id: string): string | undefined;
  /** Whether a phase of the thread's repo has this name and this chief. */
  isChief?(name: string | undefined, phase: string | undefined): boolean;
}

/** Who wrote it, as the notice says: named from {@link Authors} only, never from the comment's own text; unknown here, a neutral word. */
export function authorLabel(c: Comment, known: Authors = {}): string {
  if (c.as === "orchestrator") return c.otherRepo ? "l'orchestrateur d'un autre projet" : "l'orchestrateur";
  if (c.chiefName) return known.isChief?.(c.chiefName, c.chiefPhase) ? `${terminalLine(c.chiefName)}, chef de la phase « ${terminalLine(c.chiefPhase)} »` : "un chef de phase";
  if (c.as === "agent") {
    const title = terminalLine(c.agentCard && known.cardTitle?.(c.agentCard));
    return title ? `l'agent de « ${title} »` : "un agent";
  }
  return terminalLine(c.by && known.person?.(c.by)) || "quelqu'un";
}

/**
 * The notice owed, or null. Anti-loop: an agent wakes an agent only by an explicit `@agent`, and two
 * agent-only notices in a row on one card need a person's comment between them — so two agents
 * mentioning each other stop after one round trip. Its own author is never woken: the orchestrator
 * by its `@orchestrateur` (another repo's is not it), the card's agent (`self`) by its `@agent`. `again`: a call that needs no
 * person in between — a live phase chief's, bounded by its caller. Pure.
 */
export function mentionDue(comments: Comment[], told: MentionTold | null, handle = "agent", known: Authors = {}, self?: string, again: (c: Comment) => boolean = () => false): MentionDue | null {
  const fresh = comments.filter((c) => c.id > (told?.upTo ?? 0));
  const ownAuthor = (c: Comment) => (handle === "orchestrateur" ? c.as === "orchestrator" && !c.otherRepo : !!self && c.as === "agent" && c.agentCard === self);
  const calls = fresh.filter((c) => !ownAuthor(c) && c.mentions.some((m) => m.toLowerCase() === handle));
  if (!calls.length) return null;
  const agentOnly = calls.every((c) => !byPerson(c));
  if (agentOnly && told?.agentOnly && !fresh.some(byPerson) && !calls.some(again)) return null;
  const last = calls.reduce((a, b) => (b.id > a.id ? b : a));
  // An image may come in its own message, before the call: all of them — the last few, in a notice typed in a terminal.
  const images = [...new Set(fresh.flatMap((c) => threadImagesIn(c.text)))].slice(-MAX_NOTICE_IMAGES);
  return { upTo: Math.max(...fresh.map((c) => c.id)), agentOnly, from: authorLabel(last, known), ...(images.length ? { images } : {}) };
}

/**
 * Where a due notice goes: typed now, held back, or left for the next start's brief. At most one per
 * agent turn: it is typed only to an agent at rest, and the turn it starts must end first. Pure.
 */
export function mentionDelivery(where: { open: boolean; held: boolean; status?: string }): "send" | "wait" | "brief" {
  if (!where.open) return "brief";
  if (where.held) return "wait";
  return where.status === "idle" || where.status === "done" ? "send" : "wait";
}

/** The images as files an agent opens: their paths on this machine. Empty when none is here. */
const imagesNote = (files: string[]) => (files.length ? ` · images jointes, à ouvrir : ${files.join(" , ")}` : "");

export function mentionNotice(cardId: string, from: string, files: string[] = []): string {
  const url = `/api/cards/${encodeURIComponent(cardId)}/comments`;
  // The header is what marks the answer `agent` — without it the loop guard would read a person.
  return `[fil] ${from} t'a mentionné — lis le fil : GET ${url} · réponds-y : POST ${url} -H "x-herdwise-pane: \${HERDR_PANE_ID:-\$HC_TERMINAL_ID}" {"text":"…","attachment":{"title":"…","text":"…"}} (attachment facultatif : le détail)${imagesNote(files)}`;
}

type Db = Pick<BoardDb, "listEventsOf" | "recordEvent" | "getCard" | "identities" | "peerIdentity" | "profileOf"> & ChiefDb;

export function authorsOf(db: Db, repo: string | null | undefined): Authors {
  const here = (path: string | null | undefined) => (path && repo ? samePath(path, repo) : !path && !repo);
  return {
    person: (email) => {
      const names = repo ? db.identities()[repo]?.names : undefined;
      if (names) return Object.hasOwn(names, email) ? names[email]!.name : undefined;
      // Not shared: this machine's own git identity is the only one there is.
      return repo && email === db.peerIdentity(repo) ? (db.profileOf(email)?.name ?? localPart(email)) : undefined;
    },
    cardTitle: (id) => {
      const card = db.getCard(id);
      return card && here(card.repoPath) ? card.title : undefined;
    },
    isChief: (name, phase) =>
      db.listPhaseChiefs().some((k) => {
        const p = k.name === name ? db.getPhase(k.phaseId) : null;
        return !!p && p.name === phase && here(p.repoPath);
      }),
  };
}

/** The card's thread and its last notice, out of the journal. */
export function mentionOwed(db: Db, cardId: string): MentionDue | null {
  const events = db.listEventsOf(cardId, [COMMENT_EVENT, MENTION_TOLD_EVENT]);
  const told = events.filter((e) => e.type === MENTION_TOLD_EVENT).at(-1)?.payload as MentionTold | undefined;
  return mentionDue(threadOf(events.filter((e) => e.type === COMMENT_EVENT)), told ?? null, "agent", authorsOf(db, db.getCard(cardId)?.repoPath), cardId);
}

export function recordMentionTold(db: Db, cardId: string, due: MentionDue): void {
  db.recordEvent(cardId, MENTION_TOLD_EVENT, { upTo: due.upTo, agentOnly: due.agentOnly } satisfies MentionTold);
}

export function projectMentionNotice(repoPath: string, from: string, files: string[] = []): string {
  const url = `/api/project/comments?repo=${encodeURIComponent(repoPath)}`;
  return `[fil projet] ${from} t'a mentionné — lis le fil : GET ${url} · réponds-y : POST ${url} -H "x-herdwise-pane: \${HERDR_PANE_ID:-\$HC_TERMINAL_ID}" {"text":"…","attachment":{"title":"…","text":"…"}} (attachment facultatif : le détail)${imagesNote(files)}`;
}

/** `@orchestrateur` owed in the repo's project thread, out of the journal. `snap` says which phase chiefs live: they may call again (ADR 0087). */
export function projectMentionOwed(db: Db, repoPath: string, snap?: EngineSnapshot): MentionDue | null {
  const key = projectThreadKey(repoPath);
  const events = db.listEventsOf(key, [PROJECT_COMMENT_EVENT, PROJECT_MENTION_TOLD_EVENT]);
  const tolds = events.filter((e) => e.type === PROJECT_MENTION_TOLD_EVENT).map((e) => e.payload as MentionTold);
  const thread = threadOf(events.filter((e) => e.type === PROJECT_COMMENT_EVENT));
  const lastPerson = Math.max(0, ...thread.filter(byPerson).map((c) => c.id));
  const inARow = tolds.filter((t) => t.agentOnly && t.upTo > lastPerson).length;
  const chiefs = inARow < MAX_CHIEF_WAKES ? (snap?.agents ?? []).flatMap((a) => chiefOfPane(db, a) ?? []).filter((c) => samePath(c.phase.repoPath, repoPath)) : [];
  const again = (c: Comment) => c.as === "agent" && chiefs.some((k) => k.name === c.chiefName && k.phase.name === c.chiefPhase);
  return mentionDue(thread, tolds.at(-1) ?? null, "orchestrateur", authorsOf(db, repoPath), undefined, again);
}

export function recordProjectMentionTold(db: Db, repoPath: string, due: MentionDue): void {
  db.recordEvent(projectThreadKey(repoPath), PROJECT_MENTION_TOLD_EVENT, { upTo: due.upTo, agentOnly: due.agentOnly } satisfies MentionTold);
}

export class MentionWaker {
  private lastScan = -Infinity;
  /** Cards whose notice is being typed: a slow confirmation is not sent twice. */
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly db: BoardDb,
    private readonly herdr: Mux,
    private readonly stateDir: string,
    private readonly now: () => number = Date.now,
    private readonly confirm: (herdr: Mux, paneId: string, text: string) => Promise<boolean> = promptAndConfirm,
  ) {}

  update(snap: EngineSnapshot): void {
    if (snap.bridge === "disconnected") return;
    const now = this.now();
    if (now - this.lastScan < SCAN_MS) return;
    this.lastScan = now;
    for (const session of this.db.listOpenSessions()) {
      const { cardId, paneId } = session;
      if (!paneId || this.inFlight.has(cardId) || launching.has(cardId)) continue;
      const due = mentionOwed(this.db, cardId);
      if (!due) continue;
      const status = snap.agents.find((a) => a.paneId === paneId)?.status;
      if (mentionDelivery({ open: true, held: !!this.db.getCard(cardId)?.held, status }) !== "send") continue;
      this.inFlight.add(cardId);
      void this.confirm(this.herdr, paneId, mentionNotice(cardId, due.from, threadImageFiles(this.stateDir, this.db.getCard(cardId)?.repoPath, due.images)))
        .then((ok) => ok && recordMentionTold(this.db, cardId, due))
        .catch((err) => console.warn(`[board] mention notice failed: ${(err as Error).message}`))
        .finally(() => this.inFlight.delete(cardId));
    }
    // `@orchestrateur`: told to this machine's live orchestrator of the repo, at rest; none → its next start's prompt (orchestrator.ts).
    for (const repoPath of this.db.projectThreads()) {
      const key = projectThreadKey(repoPath);
      const paneId = findOrchestrator(snap, repoPath);
      if (!paneId || this.inFlight.has(key) || launching.has(key)) continue;
      const due = projectMentionOwed(this.db, repoPath, snap);
      if (!due) continue;
      const status = snap.agents.find((a) => a.paneId === paneId)?.status;
      if (mentionDelivery({ open: true, held: false, status }) !== "send") continue;
      this.inFlight.add(key);
      void this.confirm(this.herdr, paneId, projectMentionNotice(repoPath, due.from, threadImageFiles(this.stateDir, repoPath, due.images)))
        .then((ok) => ok && recordProjectMentionTold(this.db, repoPath, due))
        .catch((err) => console.warn(`[board] project mention notice failed: ${(err as Error).message}`))
        .finally(() => this.inFlight.delete(key));
    }
  }
}
