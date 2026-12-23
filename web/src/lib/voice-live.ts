// A live call with the project's orchestrator, or any agent (ADR 0067). The browser holds the WebRTC connection to
// OpenAI GPT-Live; the bridge only relays the SDP offer (it holds the key). A delegation the voice opens
// is sent to the bridge as text and typed into that agent's pane; the bridge hands its answer to the voice
// itself (ADR 0083). The answer still rides the app's poll tick back here, to end the wait and to be said
// from here when the bridge could not — no poll of its own.

import { getLocale } from "@/i18n";
import { apiRequest } from "@/lib/api";
import { knownAgentSaid } from "@/lib/loaders";
import { addTickPull } from "@/lib/tick";
import { holdScreen } from "@/lib/wake-lock";

/** A repo's orchestrator, or one agent's pane (`name`: what the call view calls it). */
export type VoiceTarget = { repo: string } | { pane: string; name: string };
export type Speaker = "you" | "voice";
export interface Line {
  who: Speaker;
  text: string;
}
export interface LiveCall {
  /** Mic and the voice's audio, for the wave. */
  mic: MediaStream;
  remote: Promise<MediaStream>;
  hangUp: () => void;
  setMuted: (muted: boolean) => void;
}
interface Handlers {
  onLine: (who: Speaker, delta: string) => void;
  onLive: () => void;
  onStandby: (standby: boolean) => void;
  /** A request is with the agent and its answer is not back yet. */
  onThinking: (thinking: boolean) => void;
  /** `notice`: why the bridge ended the call. */
  onEnd: (error?: string, notice?: string) => void;
}

// shortcut: the delegation event may land before the last words of the request are transcribed; wait a
// beat before reading them. A turn-complete marker in GPT-Live would replace this.
const SETTLE_MS = 700;
/** Silence after which what the operator said is read as whole. */
const ANSWER_MS = 1500;
/**
 * What the phone hears and says on its own, in the app's language. `goodbye`: worth asking the bridge whether
 * the operator wants the call over; it judges the intention, not the word. `earlyYes`: a yes said before
 * the question's own transcript came.
 */
const WORDS = {
  fr: {
    goodbye: /raccroch|\bappel\b|au revoir|[àa] (plus|bientôt|demain|toute|tout [àa] l['’]heure|la prochaine)\b|\bsalut\b|j['’]y vais|on (s['’])?arr[êe]te l[àa]|bonne (journée|soirée|nuit)|je te laisse|\b(ciao|tchao|bye)\b/i,
    earlyYes: /\b(oui|ouais)\b/i,
    you: "Opérateur : ",
    voice: "Voix : ",
    point: (asked: string) => `Point d'attente. Demandé : « ${asked} ».`,
    later: "La réponse peut prendre un moment.",
    since: (s: number) => `Depuis ${s < 60 ? `${s} s` : `${Math.round(s / 60)} min`}.`,
    doing: "Activité de l'agent : ",
    nothing: "Rien de nouveau de l'agent.",
    failed: (why: string) => `Je n'ai pas pu transmettre la question à l'agent (${why}).`,
    error: "erreur",
  },
  en: {
    goodbye: /\bhang(ing)? up\b|\bthe call\b|\b(good ?)?bye\b|\bsee (you|ya)\b|\btalk (to you )?(later|soon)\b|\bgood night\b|\bhave a (good|nice|great) (day|one|evening|night)\b|\b(gotta|got to) go\b|\bthat['’]s all\b|\bciao\b|\btake care\b|\bcatch you later\b/i,
    earlyYes: /\b(yes|yeah|yep)\b/i,
    you: "Operator: ",
    voice: "Voice: ",
    point: (asked: string) => `Waiting update. Asked: “${asked}”.`,
    later: "The answer may take a while.",
    since: (s: number) => `For ${s < 60 ? `${s} s` : `${Math.round(s / 60)} min`}.`,
    doing: "What the agent is doing: ",
    nothing: "Nothing new from the agent.",
    failed: (why: string) => `I couldn't pass the question on to the agent (${why}).`,
    error: "error",
  },
};
/** After the voice's goodbye: the operator may still speak and keep the call. */
const GOODBYE_MS = 3000;
/** Once the request is with the agent the voice says so, unless the answer is already back by then. */
const ANNOUNCE_MS = 2_000;
/** How often news of a wait is looked for; without any, silence. */
const NEWS_MS = 20_000;
/** This long without a word of the wait: one sign of life, the only one. */
const SIGN_MS = 60_000;

export async function startLiveCall(target: VoiceTarget, h: Handlers): Promise<LiveCall> {
  // Read once: a call keeps the language it opened in.
  const lang = getLocale();
  const words = WORDS[lang];
  const to: Record<string, string> = { ...("pane" in target ? { pane: target.pane } : { repo: target.repo }), lang };
  const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const pc = new RTCPeerConnection();
  for (const t of mic.getTracks()) pc.addTrack(t, mic);
  const audio = new Audio();
  audio.autoplay = true;
  const remote = new Promise<MediaStream>((resolve) => {
    pc.ontrack = (e) => {
      audio.srcObject = e.streams[0] ?? new MediaStream([e.track]);
      resolve(audio.srcObject as MediaStream);
    };
  });
  const dc = pc.createDataChannel("oai-events"); // before the offer, or it is not negotiated

  let ended = false;
  let heard = ""; // what the user said since the last delegation
  let talk = ""; // both sides of the call, so the bridge can tell what a delegation is about
  let speaker: Speaker | null = null;
  let delegation: string | null = null;
  let stopPull = () => {};
  let releaseScreen = () => {};
  // The bridge asked « Je raccroche ? »: the operator's words once the voice has spoken, in case it never delegates the yes.
  let confirm: { spoken: boolean; words: string } | null = null;
  let turn = ""; // what the operator said since the last silence or delegation
  let turnTimer: ReturnType<typeof setTimeout> | undefined;
  let delegations = 0;
  let leaving: ReturnType<typeof setTimeout> | undefined;
  let call = ""; // the bridge's handle on this session
  const replies = (after?: number) => `/api/voice/replies?${new URLSearchParams(to)}&call=${encodeURIComponent(call)}${after === undefined ? "" : `&after=${after}`}`;
  const send = (type: string, content: string, about = delegation) => {
    if (dc.readyState === "open") dc.send(JSON.stringify({ type, event_id: crypto.randomUUID(), delegation_id: about, content }));
  };
  const tell = ({ say, thinking }: { say?: string; thinking?: string }) => {
    // One append holds 500 tokens; a full memory drawer is more.
    for (const part of thinking?.match(/[\s\S]{1,1500}/g) ?? []) send("session.thinking.append", part);
    if (say) send("session.commentary.append", say);
  };
  const said = (who: Speaker, delta: string) => {
    talk = (talk + (who === speaker ? delta : `\n${words[who]}${delta.trimStart()}`)).slice(-2000);
    speaker = who;
    h.onStandby(false); // words are proof enough, should session.resumed not come
    h.onLine(who, delta);
  };
  let owed = false; // the bridge's last word on whether an answer is due
  let progress = ""; // the agent's latest `thinking`, not yet spoken of
  // The wait in hand: the request, since when, the pane it is with, and the sentence that pane had said before.
  let wait = { asked: "", at: 0, announced: false, signed: false };
  let pane = "";
  let before: string | undefined | null = null;
  /** The answers since the last look; one look at a time, or an answer would be said twice. */
  let pulling: Promise<void> | undefined;
  let look = async () => {};
  const pull = () => (pulling ??= look().finally(() => (pulling = undefined)));
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  const think = (on: boolean) => {
    if (on === (waitTimer !== undefined)) return;
    h.onThinking(on);
    if (!on) {
      clearTimeout(waitTimer);
      waitTimer = undefined;
      return;
    }
    progress = "";
    let spoke = Date.now();
    const remind = (ms: number) => {
      const mine = (waitTimer = setTimeout(async () => {
        // On a hidden page nothing polls: the voice may have had the answer already.
        await pull();
        if (waitTimer !== mine || ended) return;
        if (!owed) return remind(1_000); // not with the agent yet
        const said = pane ? knownAgentSaid(pane) : undefined;
        // What it had said before the wait is not what it is doing about this request.
        if (before === null && pane) before = said;
        const news = progress || (said && said !== before ? said : "");
        if (said) before = said;
        progress = "";
        const now = Date.now();
        const doing = news && `${words.doing}${news.slice(0, 600)}`;
        let rest = "";
        if (!wait.announced) rest = [words.later, doing].filter(Boolean).join(" ");
        else if (doing) rest = `${words.since(Math.round((now - wait.at) / 1000))} ${doing}`;
        else if (!wait.signed && now - spoke >= SIGN_MS) {
          wait.signed = true;
          rest = `${words.since(Math.round((now - wait.at) / 1000))} ${words.nothing}`;
        }
        wait.announced = true;
        if (rest) {
          spoke = now;
          tell({ say: `${words.point(wait.asked)} ${rest}` });
        }
        remind(NEWS_MS);
      }, ms));
    };
    remind(wait.announced ? NEWS_MS : ANNOUNCE_MS);
  };
  const hangUp = (error?: string, notice?: string) => {
    if (ended) return;
    ended = true;
    clearTimeout(turnTimer);
    clearTimeout(leaving);
    think(false);
    stopPull();
    releaseScreen();
    try {
      if (dc.readyState === "open") dc.send(JSON.stringify({ type: "session.close" }));
    } catch {}
    pc.close();
    for (const t of mic.getTracks()) t.stop();
    audio.srcObject = null;
    // The bridge counts the call: tell it now rather than leave it to find the line dead.
    if (call) void apiRequest("/api/voice/hangup", { method: "POST", body: JSON.stringify({ call }) }).catch(() => {});
    h.onEnd(error, notice);
  };

  const ask = (body: { text: string; confirm?: boolean; ending?: boolean; answer?: string }) =>
    apiRequest<{ say?: string; thinking?: string; hangup?: boolean; confirm?: boolean; waiting?: boolean; ask?: boolean; sent?: boolean }>("/api/voice/ask", { method: "POST", body: JSON.stringify({ ...to, ...body, talk }) }, 25_000);
  const closeSoon = () => {
    clearTimeout(leaving);
    leaving = setTimeout(() => hangUp(), GOODBYE_MS);
  };
  /** A goodbye: the voice answers it, then the call ends like the cross does — unless the operator speaks. */
  const bye = (say?: string) => {
    if (leaving) return;
    confirm = null;
    think(false);
    clearTimeout(turnTimer);
    if (say) send("session.commentary.append", say);
    closeSoon();
  };
  /** The voice may never delegate a request to hang up: the phone has the bridge judge it. */
  const checkEnding = (text: string) => {
    if (!words.goodbye.test(text)) return;
    const at = delegations;
    const read = heard.length;
    // shortcut: a delegation arriving while this is in flight may type the words before a goodbye twice.
    ask({ text, ending: true }).then(
      (r) => {
        // A delegation came meanwhile: it carries these words, and its answer the rest.
        if (!(r.confirm || r.hangup) || confirm || at !== delegations || leaving || ended) return;
        if (r.hangup) {
          heard = heard.slice(read);
          return bye(r.say);
        }
        if (!r.ask) heard = heard.slice(read); // dealt with: delegated late, they would ask twice
        confirm = { spoken: false, words: "" };
        if (r.say) send("session.commentary.append", r.say, null);
      },
      () => {},
    );
  };
  const turnOver = () => {
    const said = turn.trim();
    turn = "";
    if (ended || leaving) return;
    if (!confirm) return checkEnding(said);
    const text = confirm.words.trim();
    confirm.words = "";
    if (!text) return;
    const at = delegations;
    ask({ text, confirm: true }).then(
      (r) => {
        if (r.hangup) return bye(r.say);
        if (at !== delegations || !words.goodbye.test(text)) return;
        confirm = null; // not a yes, yet about leaving: maybe a new request
        checkEnding(text);
      },
      () => {},
    );
  };

  dc.onmessage = (e) => {
    let ev: { type?: string; delta?: string; delegation?: { id?: string }; error?: { message?: string } };
    try {
      ev = JSON.parse(String(e.data));
    } catch {
      return;
    }
    if (ev.type === "session.started") h.onLive();
    else if (ev.type === "session.paused" || ev.type === "session.resumed") h.onStandby(ev.type === "session.paused");
    else if (ev.type === "session.input_transcript.delta" && ev.delta) {
      if (leaving && ev.delta.trim()) {
        clearTimeout(leaving); // they spoke again: the call goes on
        leaving = undefined;
        think(owed);
      }
      heard += ev.delta;
      turn += ev.delta;
      said("you", ev.delta);
      if (confirm && words.earlyYes.test(ev.delta)) confirm.spoken = true;
      if (confirm?.spoken) confirm.words += ev.delta;
      clearTimeout(turnTimer);
      turnTimer = setTimeout(turnOver, ANSWER_MS);
    } else if (ev.type === "session.output_transcript.delta" && ev.delta) {
      if (confirm) confirm.spoken = true;
      if (leaving) closeSoon(); // the three seconds start once the goodbye is said
      said("voice", ev.delta);
    }
    else if (ev.type === "session.delegation.created") {
      delegation = ev.delegation?.id ?? null;
      delegations++;
      clearTimeout(turnTimer);
      setTimeout(() => {
        const text = heard.trim();
        heard = "";
        if (!text || ended || leaving) return;
        clearTimeout(turnTimer);
        turn = "";
        const answer = confirm?.words ?? "";
        confirm = null;
        const again = waitTimer !== undefined;
        const take = () => {
          wait = { asked: text.slice(0, 200), at: Date.now(), announced: false, signed: false };
          before = null;
        };
        if (!again) take();
        think(true);
        ask({ text, answer }).then(
          (r) => {
            owed = !!r.waiting;
            if (r.hangup) return bye(r.say);
            if (leaving || ended) return;
            // Another request reached the agent during a wait: it is the one to announce and cite now.
            if (again && r.sent && !r.confirm) {
              take();
              think(false); // restarts the wait's timer
            }
            think(owed);
            if (r.confirm) confirm = { spoken: false, words: "" };
            tell(r);
          },
          (err: unknown) => {
            if (ended) return;
            think(owed);
            send("session.commentary.append", words.failed(err instanceof Error ? err.message : words.error));
          },
        );
      }, SETTLE_MS);
    } else if (ev.type === "session.closed")
      void apiRequest<{ ended?: string }>(replies())
        .catch(() => null)
        .then((r) => hangUp(undefined, r?.ended));
    else if (ev.type === "error") console.warn("[voice] GPT-Live", ev.error?.message);
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed") hangUp("connection");
  };

  releaseScreen = holdScreen(); // a sleeping screen hangs the call up
  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const { sdp, call: id } = await apiRequest<{ sdp: string; call: string }>("/api/voice/session", { method: "POST", body: JSON.stringify({ ...to, sdp: offer.sdp, bridgeSays: true }) }, 25_000);
    call = id;
    // Hung up while the bridge was opening the session: it still has to be told.
    if (ended) void apiRequest("/api/voice/hangup", { method: "POST", body: JSON.stringify({ call }) }).catch(() => {});
    await pc.setRemoteDescription({ type: "answer", sdp });
    // The agent's answers since the call began, on each poll tick.
    let cursor = (await apiRequest<{ cursor: number }>(replies())).cursor;
    look = async () => {
      const r = await apiRequest<{ cursor: number; replies: { say: string; thinking: string; more?: boolean; said?: boolean }[]; ended?: string; pane?: string }>(replies(cursor)).catch(() => null);
      if (!r || ended) return;
      cursor = r.cursor;
      pane = r.pane ?? pane;
      for (const reply of r.replies) {
        if (reply.say) {
          think(false);
          think((owed = !!reply.more)); // a first answer: the wait starts over for the second
        } else progress = reply.thinking;
        if (!reply.said) tell(reply); // else the bridge gave it to the voice
      }
      if (r.ended) hangUp(undefined, r.ended);
    };
    stopPull = addTickPull(() => pull().then(() => undefined));
  } catch (err) {
    hangUp(err instanceof Error ? err.message : "error");
    throw err;
  }
  const setMuted = (muted: boolean) => {
    for (const t of mic.getTracks()) t.enabled = !muted; // silent at once, whatever the server says
    if (dc.readyState === "open") dc.send(JSON.stringify({ type: `session.input_audio.${muted ? "mute" : "unmute"}`, event_id: crypto.randomUUID() }));
  };
  return { mic, remote, hangUp: () => hangUp(), setMuted };
}
