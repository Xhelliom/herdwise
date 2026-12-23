// What a live call lasts, and what stops it (ADR 0068). The bridge attaches to each GPT-Live session on
// its sideband socket: it counts active and standby time, hangs up a call left 5 min on standby, holds the
// day's cap, and journals the call on its repo when it closes. One-shot timers only — no poll.
// It also hands the agent's answers to the voice on that socket (ADR 0083); without it, the phone does.

import type { BoardDb } from "./db.ts";
import { samePath } from "./paths.ts";
import type { VoiceLang } from "./voice-context.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import { journal, startJournal, type TurnKind } from "./voice-journal.ts";

export const VOICE_CALL_EVENT = "voice.call";
export const DEFAULT_CAP_MIN = 30;
/** USD per minute, billed per second — OpenAI pricing for gpt-live-1.1, checked 2026-12-02. */
const ACTIVE_USD = 0.05;
const STANDBY_USD = 0.02;
export const STANDBY_HANGUP_MS = 5 * 60_000;
/** Speech, or a request made of it: a session doing this is not on standby, whether or not it said it resumed. */
const ACTIVITY = new Set(["session.input_transcript.delta", "session.output_transcript.delta", "session.delegation.created"]);
/** How long before the cap the voice says it is about to hang up. */
export const WARN_MS = 15_000;
/** How long OpenAI has to answer `session.close` with the final usage before the bridge's own count stands. */
const CLOSE_WAIT_MS = 10_000;
const ATTACH_WAIT_MS = 10_000;
/** A lost sideband is attached again: this many tries, this far apart, then the call ends — nothing would count it. */
export const REATTACH_TRIES = 5;
export const REATTACH_MS = 3000;
/** One append holds 500 tokens; a `thinking` may be more. */
const THINKING_PART = /[\s\S]{1,1500}/g;
/** GPT-Live marks no end of a spoken answer: this long without a word of the voice, and it is over. */
export const SPOKEN_MS = 2000;

/** « Je regarde », « I'll check »: the voice says it is about to act — which only a delegation does. */
const ANNOUNCE =
  /\b(?:je (?:vais |m['’]en vais )?(?:regarde[rs]?|cherche[rs]?|vérifie[rs]?|(?:lui |leur )?demande[rs]?|(?:lui |leur )?pose[rs]? la question|me renseigne[rs]?|jette[rs]? un (?:œil|oeil|coup d['’](?:œil|oeil))|transmet[sz]?|transmettre|voir)|laisse[- ]moi (?:regarder|vérifier|voir|chercher|demander))\b|\b(?:i['’]ll|i will|i['’]m going to|i am going to|let me|lemme)\s+(?:go\s+|just\s+|quickly\s+)?(?:check|look|ask|find out|verify|search|see)\b|\bi['’]m\s+(?:checking|looking|asking|searching|verifying)\b/iu;
export const announcesAction = (said: string) => ANNOUNCE.test(said);

export interface Sock {
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror: (() => void) | null;
  onclose: (() => void) | null;
}
export interface Deps {
  connect: (url: string, key: string) => Sock;
  now: () => number;
  after: (ms: number, fn: () => void) => () => void;
}
const REAL: Deps = {
  connect: (url, key) => new WebSocket(url, { headers: { Authorization: `Bearer ${key}` } } as never) as unknown as Sock,
  now: Date.now,
  after: (ms, fn) => {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  },
};

/** What an agent answered: said aloud, or quiet context. */
export interface Spoken {
  say: string;
  thinking: string;
}
/** An append OpenAI has not acknowledged; `back` leaves it to the phone. */
interface Pending {
  part: Spoken;
  at: number;
  back: (call: string, part: Spoken) => void;
}

interface Call {
  id: string;
  key: string;
  repo: string;
  db: BoardDb;
  capMin: number;
  lang: VoiceLang;
  sock: Sock;
  /** The sideband is attached. */
  up: boolean;
  /** This app knows the bridge hands the answers over; one cached from before says them itself. */
  bridgeSays: boolean;
  /** The client delegation an answer is about: the latest, as on the phone. */
  delegation: string | null;
  pending: Map<string, Pending>;
  /** An attach replays the last 3 s: what was already read. */
  seen: Set<string>;
  /** Where its journal goes, and whose call it is (voice-journal.ts); none: not journaled. */
  stateDir?: string;
  target?: string;
  startedAt: number;
  /** A speech-woken session starts on standby: when the current stretch began, and what the past ones add up to. */
  paused: boolean;
  since: number;
  activeMs: number;
  pausedMs: number;
  closing: boolean;
  stopStandby: () => void;
  stopCap: () => void;
  /** The turn being said, journaled once whole; `at`: when it began. */
  heard: { at: number; text: string };
  spoken: { at: number; text: string };
  stopSpoken: () => void;
  /** A delegation came since the voice's last answer ended; the bridge nudged it since the operator last spoke. */
  delegated: boolean;
  nudged: boolean;
  /** An answer is due: the voice may talk of waiting without having announced an action. */
  owed?: () => boolean;
  /** The board's state for this call (voice-state.ts), the newest read of it, and the last one the voice was given. */
  state?: (snap: EngineSnapshot) => string;
  known: string;
  told: string;
}

interface Duration {
  activeSeconds: number;
  pausedSeconds: number;
}

const recorded = (db: BoardDb, since: number) =>
  db.listEventsSince(VOICE_CALL_EVENT, since).map((e) => ({ key: e.cardId ?? "", ...(e.payload as Duration) }));

const midnight = (now: number) => new Date(now).setHours(0, 0, 0, 0);

/** Seconds left today under the cap, calls still open included. */
export function remainingSeconds(db: BoardDb, capMin: number, now: number, calls: VoiceCalls): number {
  // shortcut: a call counts on the day it ends; split it at midnight if the cap must be exact across days.
  const done = recorded(db, midnight(now)).reduce((n, c) => n + c.activeSeconds + c.pausedSeconds, 0);
  return Math.max(0, capMin * 60 - done - calls.openSeconds());
}

/** The repo's calls journaled since `since` (ms): minutes and estimated dollars, null when there were none. */
export function voiceCost(db: BoardDb, repo: string, since: number): (Duration & { usd: number }) | null {
  const mine = recorded(db, since).filter((c) => samePath(c.key.slice("repo:".length), repo));
  if (!mine.length) return null;
  const activeSeconds = mine.reduce((n, c) => n + c.activeSeconds, 0);
  const pausedSeconds = mine.reduce((n, c) => n + c.pausedSeconds, 0);
  const usd = Math.round(((activeSeconds * ACTIVE_USD + pausedSeconds * STANDBY_USD) / 60) * 10_000) / 10_000;
  return { activeSeconds, pausedSeconds, usd };
}

export const capMessage = (capMin: number, lang: VoiceLang = "fr") =>
  lang === "en" ? `Daily limit of ${capMin} voice minutes reached (Settings › Dictation).` : `Plafond de ${capMin} min de voix par jour atteint (Réglages › Dictée).`;
/** What the bridge says on its own: the first to the voice, the other two on the phone. */
const SAID = {
  fr: {
    warn: "Préviens maintenant : le plafond de minutes du jour est atteint, tu vas raccrocher.",
    standby: "Appel raccroché après 5 min en veille.",
    over: "Appel terminé.",
    nudge: "Tu viens d'annoncer une action sans la déléguer : délègue-la maintenant, sans rien redire avant.",
  },
  en: {
    warn: "Warn them now: the day's minute limit is reached, you are about to hang up.",
    standby: "Call ended after 5 min on standby.",
    over: "Call ended.",
    nudge: "You just announced an action without delegating it: delegate it now, without saying anything first.",
  },
};

export class VoiceCalls {
  // shortcut: open calls are memory only — a bridge restart mid-call loses that call's count.
  private readonly open_ = new Map<string, Call>();
  /** call id → why the bridge ended it, for the phone to say. */
  private readonly why = new Map<string, string>();

  constructor(private readonly deps: Deps = REAL) {}

  now(): number {
    return this.deps.now();
  }

  openSeconds(): number {
    return [...this.open_.values()].reduce((n, c) => n + (this.deps.now() - c.startedAt) / 1000, 0);
  }

  ended(id: string): string | undefined {
    return this.why.get(id);
  }

  /** Attaches to the session; false when the sideband cannot be had — a call nothing counts is not opened. */
  async open({ id, repo, key, db, capMin, lang = "fr", stateDir, target, owed, state, told = "", bridgeSays = false }: { id: string; repo: string; key: string; db: BoardDb; capMin: number; lang?: VoiceLang; stateDir?: string; target?: string; owed?: () => boolean; state?: (snap: EngineSnapshot) => string; told?: string; bridgeSays?: boolean }): Promise<boolean> {
    const sock = await this.attach(id, key);
    if (!sock) return false;
    const now = this.deps.now();
    const call: Call = {
      id, key, repo, db, capMin, lang, sock, up: true, bridgeSays, delegation: null, pending: new Map(), seen: new Set(), stateDir, target, startedAt: now, paused: true, since: now, activeMs: 0, pausedMs: 0, closing: false,
      stopStandby: () => {}, stopCap: () => {}, heard: { at: now, text: "" }, spoken: { at: now, text: "" }, stopSpoken: () => {}, delegated: false, nudged: false, owed, state, known: told, told,
    };
    this.open_.set(id, call);
    if (stateDir && target) startJournal(stateDir, id, target, now);
    this.listen(call, sock);
    this.armStandby(call);
    this.armCaps();
    return true;
  }

  private async attach(id: string, key: string): Promise<Sock | null> {
    const sock = this.deps.connect(`wss://api.openai.com/v1/live/sessions/${encodeURIComponent(id)}/attach`, key);
    const attached = await new Promise<boolean>((resolve) => {
      const stop = this.deps.after(ATTACH_WAIT_MS, () => resolve(false));
      const done = (ok: boolean) => (stop(), resolve(ok));
      sock.onopen = () => done(true);
      sock.onerror = sock.onclose = () => done(false);
    });
    if (attached) return sock;
    sock.close();
    return null;
  }

  private listen(call: Call, sock: Sock): void {
    call.sock = sock;
    call.up = true;
    sock.onmessage = (e) => this.event(call, String(e.data));
    sock.onerror = () => {};
    sock.onclose = () => void this.lost(call);
  }

  /** The sideband dropped: the phone hands the answers over while the bridge attaches again. */
  // shortcut: a session.paused missed meanwhile leaves the call counted active; OpenAI's final usage corrects it.
  private async lost(call: Call): Promise<void> {
    if (call.closing || this.open_.get(call.id) !== call) return this.finish(call);
    call.up = false;
    for (const id of [...call.pending.keys()]) this.giveBack(call, id);
    for (let i = 0; i < REATTACH_TRIES; i++) {
      if (i) await new Promise<void>((resolve) => void this.deps.after(REATTACH_MS, resolve));
      if (this.open_.get(call.id) !== call) return;
      const sock = await this.attach(call.id, call.key);
      if (!sock) continue;
      if (this.open_.get(call.id) !== call) return sock.close();
      this.listen(call, sock);
      if (call.closing) this.send(call, { type: "session.close" }); // hung up meanwhile
      else this.tellState(call);
      return;
    }
    this.finish(call);
  }

  /**
   * Hands an agent's answer to the voice of every open call with this target; returns the calls it went to. `back`
   * gets what OpenAI refused, or had not acknowledged when the socket dropped. Sent on standby too, as the phone
   * does: the docs do not say what an append does then, and holding it would only be later.
   */
  deliver(target: string, { say, thinking }: Spoken, back: Pending["back"]): string[] {
    const given: string[] = [];
    for (const call of this.open_.values()) {
      if (call.target !== target || !call.bridgeSays || !call.up || call.closing) continue;
      given.push(call.id);
      const parts = [...(thinking.match(THINKING_PART) ?? []).map((t) => ({ say: "", thinking: t })), ...(say ? [{ say, thinking: "" }] : [])];
      for (const part of parts) {
        const event_id = crypto.randomUUID();
        call.pending.set(event_id, { part, at: this.deps.now(), back });
        this.send(call, { type: part.say ? "session.commentary.append" : "session.thinking.append", event_id, delegation_id: call.delegation, content: part.say || part.thinking });
      }
    }
    return given;
  }

  private giveBack(call: Call, eventId: string): void {
    const p = call.pending.get(eventId);
    if (p && call.pending.delete(eventId)) p.back(call.id, p.part);
  }

  live(): boolean {
    return this.open_.size > 0;
  }

  /** Reads each open call's state again and gives it to the voice if it changed. */
  refreshState(snap: EngineSnapshot): void {
    for (const call of this.open_.values()) {
      if (!call.state || call.closing) continue;
      call.known = call.state(snap) || call.known;
      this.tellState(call);
    }
  }

  /**
   * Silent context. On standby it waits for `session.resumed`: only speech is documented to wake a session, and
   * an append to a stopped timeline stays pending — so nothing is sent, and the newest state goes at the wake.
   */
  private tellState(call: Call): void {
    if (!call.up || call.paused || call.closing || call.known === call.told) return;
    call.told = call.known;
    this.send(call, { type: "session.thinking.append", event_id: `state-${this.deps.now()}`, delegation_id: null, content: call.known });
  }

  /** Asks OpenAI to close; `why` is what the phone will say. */
  hangUp(id: string, why = ""): void {
    const call = this.open_.get(id);
    if (!call) return;
    if (why) this.why.set(id, why);
    call.closing = true;
    call.stopStandby();
    call.stopCap();
    this.send(call, { type: "session.close" });
    call.stopCap = this.deps.after(CLOSE_WAIT_MS, () => this.finish(call));
  }

  private send(call: Call, ev: object): void {
    try {
      call.sock.send(JSON.stringify(ev));
    } catch {}
  }

  /** A delegation's text, an agent's answer or a step with its duration, journaled on every open call with this target. */
  note(target: string, who: TurnKind, text: string, ms?: number): void {
    for (const c of this.open_.values()) if (c.target === target) this.journal(c, { at: this.deps.now(), who, text, ms });
  }

  private journal(call: Call, turn: { at: number; who: TurnKind; text: string; ms?: number }): void {
    if (call.stateDir) journal(call.stateDir, call.id, turn);
  }

  private flushHeard(call: Call): void {
    this.journal(call, { ...call.heard, who: "operator" });
    call.heard.text = "";
  }

  /** The voice's answer is over: journaled, and an action it announced without delegating gets one nudge. */
  private spokenOver(call: Call): void {
    call.stopSpoken();
    const said = call.spoken.text.trim();
    call.spoken.text = "";
    if (!said) return;
    this.journal(call, { at: call.spoken.at, who: "voice", text: said });
    const delegated = call.delegated;
    call.delegated = false;
    if (call.closing || delegated || call.nudged || call.owed?.() || !announcesAction(said)) return;
    call.nudged = true;
    const content = SAID[call.lang].nudge;
    this.send(call, { type: "session.instructions.append", event_id: `nudge-${this.deps.now()}`, delegation_id: null, content });
    this.journal(call, { at: this.deps.now(), who: "nudge", text: content });
  }

  private event(call: Call, raw: string): void {
    let ev: { type?: string; event_id?: string; client_event_id?: string; error?: { client_event_id?: string }; delegation?: { id?: string }; delta?: string; usage?: { active_seconds?: number; paused_seconds?: number } };
    try {
      ev = JSON.parse(raw);
    } catch {
      return;
    }
    if (ev.event_id) {
      if (call.seen.has(ev.event_id)) return;
      call.seen.add(ev.event_id);
    }
    const now = this.deps.now();
    if (ev.type === "session.input_transcript.delta" && ev.delta) {
      if (call.spoken.text) this.spokenOver(call); // cut off: what it said so far is its answer
      // A new turn of the operator's: it may be nudged once more.
      if (!call.heard.text) Object.assign(call, { heard: { at: now, text: "" }, nudged: false });
      call.heard.text += ev.delta;
    } else if (ev.type === "session.output_transcript.delta" && ev.delta) {
      if (call.heard.text) this.flushHeard(call);
      if (!call.spoken.text) call.spoken.at = now;
      call.spoken.text += ev.delta;
      call.stopSpoken();
      call.stopSpoken = this.deps.after(SPOKEN_MS, () => this.spokenOver(call));
    } else if (ev.type === "session.delegation.created") {
      call.delegated = true;
      call.delegation = ev.delegation?.id ?? null;
    } else if (ev.type === "session.commentary.appended" || ev.type === "session.thinking.appended") {
      const p = call.pending.get(ev.client_event_id ?? "");
      call.pending.delete(ev.client_event_id ?? "");
      if (p?.part.say) this.journal(call, { at: now, who: "step", text: "voiced", ms: now - p.at });
    } else if (ev.type === "error") this.giveBack(call, ev.error?.client_event_id ?? "");
    if (ev.type === "session.paused") this.standby(call, true);
    else if (ev.type === "session.resumed" || (call.paused && ACTIVITY.has(ev.type ?? ""))) this.standby(call, false);
    else if (ev.type === "session.closed") this.finish(call, ev.usage);
  }

  private standby(call: Call, paused: boolean): void {
    this.stretch(call);
    call.paused = paused;
    if (!call.closing) this.armStandby(call);
    this.tellState(call);
  }

  private stretch(call: Call): void {
    const now = this.deps.now();
    if (call.paused) call.pausedMs += now - call.since;
    else call.activeMs += now - call.since;
    call.since = now;
  }

  private armStandby(call: Call): void {
    call.stopStandby();
    call.stopStandby = call.paused ? this.deps.after(STANDBY_HANGUP_MS, () => this.hangUp(call.id, SAID[call.lang].standby)) : () => {};
  }

  /** The calls open at once share what is left of the day: re-armed whenever one opens or closes. */
  private armCaps(): void {
    const live = [...this.open_.values()].filter((c) => !c.closing);
    for (const call of live) {
      call.stopCap();
      const left = (remainingSeconds(call.db, call.capMin, this.deps.now(), this) * 1000) / live.length;
      call.stopCap = this.deps.after(Math.max(0, left - WARN_MS), () => {
        call.closing = true;
        // shortcut: a session on standby may not speak this; the phone shows the reason either way.
        this.send(call, { type: "session.commentary.append", delegation_id: null, content: SAID[call.lang].warn });
        call.stopCap = this.deps.after(Math.min(left, WARN_MS), () => this.hangUp(call.id, capMessage(call.capMin, call.lang)));
      });
    }
  }

  private finish(call: Call, usage?: { active_seconds?: number; paused_seconds?: number }): void {
    if (this.open_.get(call.id) !== call) return;
    this.open_.delete(call.id);
    call.stopStandby();
    call.stopCap();
    call.closing = true;
    this.spokenOver(call);
    if (call.heard.text) this.flushHeard(call);
    this.stretch(call);
    const seconds = (given: number | undefined, mine: number) => Math.round(given ?? mine / 1000);
    call.db.recordEvent(`repo:${call.repo}`, VOICE_CALL_EVENT, {
      activeSeconds: seconds(usage?.active_seconds, call.activeMs),
      pausedSeconds: seconds(usage?.paused_seconds, call.pausedMs),
    });
    if (!this.why.has(call.id)) this.why.set(call.id, SAID[call.lang].over);
    try {
      call.sock.close();
    } catch {}
    this.armCaps();
  }
}

export const voiceCalls = new VoiceCalls();
