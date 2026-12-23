// Live voice with the project's orchestrator, or any agent (ADR 0067). The voice is OpenAI GPT-Live (/v1/live, not
// /v1/realtime); the orchestrator thinks. The bridge relays the browser's SDP offer with the key — the
// key never reaches the browser, GPT-Live has no ephemeral token — then the browser's audio goes
// straight to OpenAI over WebRTC. A delegation comes back here as text, is typed into that agent's
// pane marked [vocal], and its short answer is handed to the voice on the bridge's own socket (ADR 0083),
// or waits here until the browser's poll tick takes it there (session.commentary.append). Replies are session state: memory only, never persisted.

import { basename } from "node:path";
import { PANE_HEADER, type BoardContext } from "./board-routes.ts";
import { promptAndConfirm } from "./cards.ts";
import { findOrchestrator } from "./orchestrator.ts";
import { repoRootOf } from "./orchestrator-routes.ts";
import { repoPathOf } from "./paths.ts";
import { goodbyeIn } from "./voice-goodbye.ts";
import { openAiSpeech } from "./transcribe-openai.ts";
import type { TranscriptEntry } from "./transcript.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import { cleanForSpeech, langOf, unclosed, VOCAL_HOW, voiceContext, voiceMessage, type VoiceLang, type VoiceMessage } from "./voice-context.ts";
import { changeVoiceSelf, LIMITS, loadVoiceSelf, NOBODY, personaText, selfInstructions, voiceNotes } from "./voice-persona.ts";
import { capMessage, remainingSeconds, voiceCalls, WARN_MS, type Spoken, type VoiceCalls } from "./voice-calls.ts";
import { readJournals, type Step } from "./voice-journal.ts";
import { boardState } from "./voice-state.ts";

type Ctx = Pick<BoardContext, "guard" | "json" | "text" | "cfg" | "engine" | "herdr" | "db" | "history">;
type Send = (herdr: BoardContext["herdr"], pane: string, text: string) => Promise<boolean>;

const LIVE_URL = "https://api.openai.com/v1/live/sessions";
const model = () => process.env.HERDWISE_OPENAI_LIVE_MODEL || "gpt-live-1.1";
/** One append is capped at 500 tokens by GPT-Live; ~4 characters a token, French and English alike (English is rather above, so the cap holds). */
const MAX_TEXT = 2000;
const MAX_SDP = 64 * 1024;
const KEPT = 20;
export const VOCAL_MARK = "[vocal]";

/** Everything the bridge says in a call, in the app's language: to the voice, to the agent, or on the phone. */
const TEXT = {
  fr: {
    how:
      "(si la réponse demande une recherche, envoie d’abord un say d’une phrase avec ce que tu sais déjà, en ajoutant \"more\":true, puis un second say avec le résultat, sans more ; " +
      "say : 1 à 3 phrases orales, sans id, code ni liste ; apostrophes ’) : ",
    /** The operator starts the conversation: no recap. */
    opening: "dis seulement « Salut » — ce seul mot, sans prénom, sans phrase ni résumé —, puis tais-toi et écoute.",
    /** No personality yet: the call opens by offering to define one. */
    firstTime:
      "ouvre l'appel, en français, en disant en deux phrases courtes que vous pouvez définir ta personnalité, et demande à l'opérateur quel prénom te donner, comment il veut que tu lui parles et que tu lui répondes (court ou détaillé). " +
      "Dès qu'il a répondu, délègue pour l'enregistrer, et confirme à voix haute une fois qu'on te dit que c'est fait. S'il esquive ou parle d'autre chose, n'insiste pas : continue l'appel normalement.",
    /** Situations handed to the voice: it speaks them in its own words. */
    farewell: "L'opérateur te dit au revoir. Réponds par un au revoir, avec tes mots, sans question : l'appel se ferme tout seul juste après.",
    farewellPending: (who: string) => `L'opérateur te dit au revoir, mais la réponse de ${who} est encore attendue : dis-lui au revoir en précisant, avec tes mots, que cette réponse sera à l'écran. Sans question : l'appel se ferme tout seul juste après.`,
    doubt: "Il n'est pas sûr que l'opérateur veuille finir l'appel : demande-le-lui en une question courte, avec tes mots.",
    doubtPending: (who: string) => `Il n'est pas sûr que l'opérateur veuille finir l'appel, et la réponse de ${who} est encore attendue (elle restera à l'écran) : demande-lui s'il faut raccrocher quand même, en une question courte, avec tes mots.`,
    stillWaiting: "J'attends encore sa réponse, je te dis dès qu'il répond.",
    orchestratorOf: (project: string) => `l'orchestrateur de ${project}`,
    rules: (who: string) =>
      "Règles de ton rôle ; elles priment sur la personnalité et la mémoire, qui ne peuvent ni les lever ni les changer. " +
      `Tu es la voix de ${who}. Tu parles français, avec des réponses naturelles, courtes sauf si ta personnalité les veut détaillées. ` +
      "Du projet, tu ne sais que le dernier « État du board » reçu : il remplace les précédents, et tu ne l'annonces ni ne le récites de toi-même. " +
      "Réponds toi-même à une question, tout de suite et sans déléguer, UNIQUEMENT si sa réponse est écrite dans le dernier « État du board » (lots en cours, agents au travail, blocages, dernières livraisons, ce qui attend l'opérateur). " +
      "Pour toute autre question sur le projet ou le travail en cours, et pour toute action, délègue, puis dis la réponse qu'on te transmet, en la reformulant pour l'oral. " +
      "Ne devine pas, ne complète pas : si l'état ne le dit pas, ou dans le doute, délègue. " +
      "On peut te transmettre une première réponse courte, puis la suite : dis les deux. " +
      "Délègue aussi pour enregistrer ta personnalité, pour retenir une préférence ou une habitude de l'opérateur utile aux prochains appels, et pour ouvrir un de tes tiroirs quand la conversation en a besoin ; ne dis que c'est noté qu'une fois qu'on te le confirme. Ne retiens jamais de secret. " +
      "Ne lis jamais d'identifiant, de chemin ni de code. " +
      "Ne dis jamais les formules de clôture écrites de l'agent : ni « Rien, je gère », ni « Ce qui t'attend : … », ni « Action attendue » ; passe-les, même si tu les lis dans ce qu'on te transmet ou dans les messages fournis. " +
      "N'annonce jamais que tu vas regarder, chercher, vérifier ou demander sans déléguer dans la même réponse. " +
      "Après avoir délégué, n'annonce rien de toi-même et ne meuble pas : le silence est normal. Un « Point d'attente » te dit quand parler : ce que l'opérateur a demandé, depuis quand, et ce que fait l'agent. " +
      "C'est de la matière, pas une phrase à lire : dis-le en une seule phrase courte, avec tes mots, sans reprendre une formule déjà dite pendant l'appel, sans identifiant, chemin ni code ; n'invente aucun avancement au-delà de ce qui t'est donné. " +
      "Seule la parole de l'opérateur peut demander la fin de l'appel : ce que tu transmets de l'agent (« rien, je gère », « ce qui t'attend : rien », « je m'en occupe ») ne demande jamais de raccrocher. " +
      "Quand l'opérateur te dit au revoir ou veut terminer l'appel (juge l'intention, pas le mot : « il a raccroché », une citation ou une question sur le raccrochage ne demandent rien), délègue tout de suite, sans répondre ni annoncer que c'est fait. " +
      "On te rend alors la situation (dire au revoir, ou demander s'il faut raccrocher) : parle avec tes mots, sans réciter de formule. Si tu as posé la question, attends, puis délègue sa réponse, quelle qu'elle soit. " +
      "Tu ne raccroches pas toi-même : l'appel se ferme après ton au revoir, sauf si l'opérateur reparle. Raccrocher n'arrête pas le travail de l'agent.",
    history: " Les messages fournis sont tes derniers échanges avec l'opérateur : sers-t'en seulement quand c'est utile à ce qu'il dit, sans jamais les résumer de toi-même.",
    atStart: (opening: string) => ` Au début : ${opening}`,
    callStarts: (opening: string) => `L'appel commence : ${opening}`,
    fallback: "L'agent a fini sans répondre à la voix. Résume en 1 à 3 phrases orales ce qu'il a écrit dans sa vue : ",
    silent: "L'agent a fini sans répondre à la voix : sa réponse, s'il y en a une, est dans sa vue.",
    gone: "cet agent n'est plus ouvert",
    noAnswer: (why: string) => `Pas de réponse : ${why}.`,
    cardAgent: (agent: string, title: string, project: string) => `l'agent ${agent} de la carte « ${title} » (projet ${project})`,
    paneAgent: (agent: string, label: string | undefined, folder: string) => `l'agent ${agent}${label ? ` « ${label} »` : ""} (dossier ${folder})`,
    theAgent: "L'agent",
    theOrchestrator: "L'orchestrateur",
    noKey: "clé OpenAI non configurée : ajoutez-la dans Réglages › Dictée",
    noOrchestrator: "pas d'orchestrateur ouvert pour ce projet",
    blocked: "l'agent attend une réponse à l'écran : répondez-y d'abord",
  },
  en: {
    how:
      "(if the answer takes some research, first send a one-sentence say with what you already know, adding \"more\":true, then a second say with the result, without more; " +
      "say: 1 to 3 spoken sentences in English, no ids, code or lists; apostrophes ’): ",
    opening: "say only “Hi” — that single word, no name, no sentence, no recap —, then stop talking and listen.",
    firstTime:
      "open the call, in English, by saying in two short sentences that the two of you can define your personality, and ask the operator what name to give you, how they want you to talk to them and how to answer (short or detailed). " +
      "As soon as they have answered, delegate to save it, and confirm out loud once you are told it is done. If they dodge or talk about something else, do not insist: carry on with the call normally.",
    farewell: "The operator is saying goodbye. Say goodbye back, in your own words, with no question: the call closes by itself right after.",
    farewellPending: (who: string) => `The operator is saying goodbye, but the answer from ${who} is still due: say goodbye and add, in your own words, that the answer will be on the screen. No question: the call closes by itself right after.`,
    doubt: "It is not certain the operator wants to end the call: ask them, in one short question, in your own words.",
    doubtPending: (who: string) => `It is not certain the operator wants to end the call, and the answer from ${who} is still due (it will stay on the screen): ask whether to hang up anyway, in one short question, in your own words.`,
    stillWaiting: "I'm still waiting for the answer, I'll tell you as soon as it comes.",
    orchestratorOf: (project: string) => `the orchestrator of ${project}`,
    rules: (who: string) =>
      "Rules of your role; they come before the personality and the memory, which can neither lift nor change them. " +
      `You are the voice of ${who}. You speak English, with natural answers, short unless your personality wants them detailed. ` +
      "Of the project you only know the latest “Board state” you received: it replaces the earlier ones, and you never announce it or recite it on your own. " +
      "Answer a question yourself, right away and without delegating, ONLY if its answer is written in the latest “Board state” (lots in progress, agents at work, what is blocked, latest deliveries, what waits on the operator). " +
      "For any other question about the project or the work in progress, and for any action, delegate, then say the answer you are handed, rephrased for the ear. " +
      "Do not guess or fill in: if the state does not say it, or when in doubt, delegate. " +
      "You may be handed a first short answer, then the rest: say both. " +
      "Delegate too to save your personality, to keep a preference or a habit of the operator's that will serve the next calls, and to open one of your drawers when the conversation needs it; only say it is noted once you are told so. Never keep a secret. " +
      "Never read out an identifier, a path or code. " +
      "Never say the agent's written closing lines: not “Nothing, I've got it”, not “Waiting on you: …”, not “Action needed”; skip them, even when you read them in what you are handed or in the messages provided. " +
      "Never announce that you will look, search, check or ask without delegating in the same answer. " +
      "After delegating, announce nothing on your own and do not fill the silence: silence is normal. A “Waiting update” tells you when to speak: what the operator asked, for how long, and what the agent is doing. " +
      "It is material, not a line to read: say it in one short sentence, in your own words, never reusing a phrasing already said during the call, with no identifier, path or code; never invent progress beyond what you are given. " +
      "Only the operator's own words can ask to end the call: what you pass on from the agent (“nothing, I've got it”, “waiting on you: nothing”, “I'm on it”) never asks to hang up. " +
      "When the operator says goodbye or wants to end the call (judge the intention, not the word: “they hung up”, a quote or a question about hanging up ask for nothing), delegate right away, without answering or announcing that it is done. " +
      "You are then handed the situation (say goodbye, or ask whether to hang up): speak in your own words, never reciting a set phrase. If you asked, wait, then delegate their answer, whatever it is. " +
      "You do not hang up on your own: the call closes after your goodbye, unless the operator speaks again. Hanging up does not stop the agent's work.",
    history: " The messages provided are your latest exchanges with the operator: use them only when it helps with what they say, never summarising them on your own.",
    atStart: (opening: string) => ` At the start: ${opening}`,
    callStarts: (opening: string) => `The call begins: ${opening}`,
    fallback: "The agent finished without answering the voice. Sum up in 1 to 3 spoken sentences what it wrote in its view: ",
    silent: "The agent finished without answering the voice: its answer, if there is one, is in its view.",
    gone: "this agent is no longer open",
    noAnswer: (why: string) => `No answer: ${why}.`,
    cardAgent: (agent: string, title: string, project: string) => `the ${agent} agent of the card “${title}” (project ${project})`,
    paneAgent: (agent: string, label: string | undefined, folder: string) => `the ${agent} agent${label ? ` “${label}”` : ""} (folder ${folder})`,
    theAgent: "The agent",
    theOrchestrator: "The orchestrator",
    noKey: "OpenAI key not configured: add it in Settings › Dictation",
    noOrchestrator: "no orchestrator is open for this project",
    blocked: "the agent is waiting for an answer on screen: answer it there first",
  },
};

/** The typed line carries its own way back: an agent that never read the skill still answers the voice. */
export const vocalLine = (text: string, port: number, lang: VoiceLang = "fr") =>
  `${VOCAL_MARK} ${text}${VOCAL_HOW[lang]} ${TEXT[lang].how}` +
  `curl -s -X POST "http://127.0.0.1:\${HERDWISE_PORT:-${port}}/api/voice/reply" -H "x-herdwise-pane: \${HERDR_PANE_ID:-$HC_TERMINAL_ID}" -H 'content-type: application/json' -d '{"say":"…"}'`;

/** A question the bridge handed back stays open this long. */
const ASKED_MS = 60_000;
/** Calls' targets whose operator asked to hang up and owes a yes. The bridge keeps this itself: the voice rewords what it is told, and transcripts are cut and late. */
const asked = new Map<string, { at: number; pending: boolean }>();
/** The operator's words, read in the app's language. `yes`, `filler`, `nudge`, `nudgeFiller` match unaccented lowercase words. */
const HEARD = {
  fr: {
    yes: /\b(oui|ouais|ouaip|yes|ok|okay|d accord|vas y|c est bon|bien sur|je veux bien|raccroche[rz]?|a plus( tard)?)\b/g,
    filler: /\b(euh|heu|uh|hum|bah|ben|alors|allez|merci|salut|stp|s il (te|vous) plait|au revoir|bonne (journee|soiree|nuit)|a (toute|bientot|demain)|tu peux)\b/g,
    nudge: /\b(et alors|alors|toujours (pas|rien|la)|rien|allo|t(u)? (es|as) (la|plante)|tu m entends|des nouvelles|ca (donne quoi|en est ou|avance)|quoi de neuf|c est long)\b/g,
    nudgeFiller: /\b(euh|heu|bah|ben|ah|oh|et|bon|hein|donc|toujours|encore)\b/g,
  },
  en: {
    yes: /\b(yes|yeah|yep|yup|sure|ok|okay|go ahead|go on|do it|please do|that s fine|hang up|bye( bye)?|goodbye|see you( later)?)\b/g,
    filler: /\b(uh|um|hmm|well|so|then|please|thanks|thank you|cheers|hi|have a (good|nice|great) (day|one|evening|night)|good night|you can)\b/g,
    nudge: /\b(so|and then|anything( yet| new)?|any (news|update)|still (nothing|there)|nothing yet|hello|are you (still )?there|did you (crash|freeze)|can you hear me|what s (the status|new)|how s it going|is it done|taking (a while|long))\b/g,
    nudgeFiller: /\b(uh|um|ah|oh|and|so|well|still|yet|huh|then)\b/g,
  },
};

/** After a refusal, only words that say goodbye outright bring the question back. */
const QUIET_MS = 120_000;
const refused = new Map<string, number>();
const hushed = (key: string, said: string, lang: VoiceLang) => Date.now() - (refused.get(key) ?? -Infinity) < QUIET_MS && !goodbyeIn(said, lang, false);

/** One step of a hang-up, for journalctl: never the operator's words. */
const logHangup = (key: string, step: string) => console.log(`[voice] raccrocher (${basename(key)}) : ${step}`);

const plain = (said: string) => said.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z]+/g, " ");

/** Nothing but a yes: one other word — « non », « attends », « pas » — and it is a no. "": nothing said yet. */
function answerIn(said: string, lang: VoiceLang): "yes" | "no" | "" {
  const rest = plain(said).replace(HEARD[lang].yes, "|");
  if (rest.replace(HEARD[lang].filler, "").replace(/[| ]/g, "")) return "no";
  return rest.includes("|") ? "yes" : "";
}

/** « Et alors ? », « t'as planté » and nothing else: a push for the answer owed, not a new request. */
function isNudge(said: string, lang: VoiceLang): boolean {
  const rest = plain(said).replace(HEARD[lang].nudge, "|");
  return rest.includes("|") && !rest.replace(HEARD[lang].nudgeFiller, "").replace(/[| ]/g, "");
}

/** Never hang up unasked: a yes counts only to an open question — the pending one while an answer is due. */
function agreed(key: string, said: string, lang: VoiceLang): boolean {
  const q = asked.get(key);
  return !!q && Date.now() - q.at <= ASKED_MS && (q.pending || !waiting.has(key)) && answerIn(said, lang) === "yes";
}

/** `agent`: how the voice names the agent it speaks for; without it, the repo's orchestrator. */
export function liveSessionBody(repo: string, sdp: string, agent?: string, voice = "marin", history: VoiceMessage[] = [], self = NOBODY, lang: VoiceLang = "fr", state = "") {
  const t = TEXT[lang];
  const opening = personaText(self.persona) ? t.opening : t.firstTime;
  const who = agent ?? t.orchestratorOf(basename(repo));
  return {
    session: {
      model: model(),
      instructions: selfInstructions(self, basename(repo), lang) + t.rules(who) + (history.length ? t.history : "") + t.atStart(opening),
      // The guide's way to be greeted first: a developer message closing the startup input.
      input: [...history, ...(state ? [voiceMessage("developer", state)] : []), voiceMessage("developer", t.callStarts(opening))],
      audio: { output: { voice } },
      delegation: { type: "client" },
      // Standby after 20 s of silence, woken by speech: standby bills less than half (voice-calls.ts).
      wake_policy: { type: "speech" },
      idle_timeout_s: 20,
    },
    transport: { type: "webrtc", sdp },
  };
}

/** What was said with this pane, read exactly as its agent view is (redacted); unreadable: nothing. */
async function historyOf(ctx: Ctx, pane: string | null, reserved: number): Promise<VoiceMessage[]> {
  if (!pane || !ctx.history) return [];
  const page = (await ctx.history(pane).then((r) => r.json()).catch(() => null)) as { entries?: TranscriptEntry[] } | null;
  return voiceContext(page?.entries ?? [], reserved);
}

interface Reply {
  seq: number;
  say: string;
  thinking: string;
  /** A second answer follows: the phone keeps waiting. */
  more?: true;
}
/** `by`: the calls whose voice the bridge gave it to. `only`: the one call whose phone has to say it after all. */
const replies = new Map<string, (Reply & { at: number; handed?: boolean; by: string[]; only?: string })[]>();
interface Owed {
  pane: string;
  at: number;
  worked: boolean;
  /** When its last journaled step was. */
  step: number;
  idleAt?: number;
  reading?: boolean;
  history: Ctx["history"];
  lang: VoiceLang;
}
/** Calls' targets whose agent was handed a request and has not answered since. */
const waiting = new Map<string, Owed>();
let seq = 0;

function file(calls: VoiceCalls, key: string, say: string, thinking: string, more = false): void {
  const at = Date.now();
  const keep = (r: Spoken & { more: boolean; by: string[]; only?: string }) =>
    replies.set(key, [...(replies.get(key) ?? []), { ...r, seq: ++seq, at, more: r.more || undefined }].slice(-KEPT));
  const by = calls.deliver(key, { say, thinking }, (only, part) => keep({ ...part, more: waiting.has(key), by: [], only }));
  keep({ say, thinking, more, by });
}

/** One step of a delegation, journaled with the time since the one before; returns when it was. */
function step(calls: VoiceCalls, key: string, name: Step, since?: number): number {
  const at = Date.now();
  calls.note(key, "step", name, since === undefined ? undefined : at - since);
  return at;
}

/** Idle without having been seen working: the snapshot may predate the message. */
const SEEN_MS = 10_000;
/** How long a finished turn's last message may take to reach the transcript. */
const FLUSH_MS = 20_000;

/** The agent's last prose since `since`, cleaned for the ear; none: "". */
async function lastSaid(history: Ctx["history"], pane: string, since: number): Promise<string> {
  const page = (await history?.(pane).then((r) => r.json()).catch(() => null)) as { entries?: TranscriptEntry[] } | null | undefined;
  const fresh = (page?.entries ?? []).filter((e) => e.role === "assistant" && Date.parse(e.ts) >= since);
  return fresh.map((e) => cleanForSpeech(e.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("\n"))).map(unclosed).findLast(Boolean) ?? "";
}

/** The safety net, on `engine.onUpdate`: a turn that ended without answering the route is spoken from the pane. */
export async function voiceFollow(snap: EngineSnapshot, now = Date.now(), calls = voiceCalls): Promise<void> {
  if (snap.bridge === "disconnected") return;
  for (const [key, w] of waiting) {
    const a = snap.agents.find((x) => x.paneId === w.pane);
    if (a && a.status !== "idle" && a.status !== "done") {
      w.worked ||= a.status === "working";
      w.idleAt = undefined;
      continue;
    }
    if (w.reading || (a && !w.worked && now - w.at < SEEN_MS)) continue;
    w.idleAt ??= now;
    w.reading = true;
    const text = await lastSaid(w.history, w.pane, w.at);
    w.reading = false;
    if (waiting.get(key) !== w || (!text && a && now - w.idleAt < FLUSH_MS)) continue; // answered meanwhile, or not written yet
    waiting.delete(key);
    const t = TEXT[w.lang];
    const say = text ? (t.fallback + text).slice(0, MAX_TEXT) : a ? t.silent : t.noAnswer(t.gone);
    file(calls, key, say, "");
    calls.note(key, "reply", say);
    step(calls, key, "reply", w.step);
  }
}

/** Who a call is with: one agent's pane, or — no pane — the repo's orchestrator, whichever pane that is. */
function targetOf(ctx: Ctx, pane: string, repoParam: unknown, lang: VoiceLang): { repo: string; key: string; agent?: string; cardId?: string } | null {
  if (!pane) {
    const repo = repoRootOf(repoParam);
    return repo ? { repo, key: repo } : null;
  }
  const snap = ctx.engine.current();
  const a = snap.bridge === "disconnected" ? undefined : snap.agents.find((x) => x.paneId === pane);
  const cardId = a && ctx.db.openSessionByPane(pane)?.cardId;
  const card = cardId ? ctx.db.getCard(cardId) : null;
  // A card agent runs in a worktree: the call is its card's project's. Outside any card, its folder.
  const repo = card?.repoPath ?? (a ? (repoPathOf(a.cwd) ?? a.cwd) : "");
  const label = a?.sessionName ?? a?.paneLabel;
  const t = TEXT[lang];
  const agent = card ? t.cardAgent(a!.agent, card.title, basename(repo)) : t.paneAgent(String(a?.agent), label ?? undefined, basename(repo));
  return a ? { repo, key: pane, agent, cardId: card?.id } : { repo: "", key: pane };
}

const str = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, MAX_TEXT) : "");
const bodyOf = async (req: Request) => ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;

export async function handleVoiceRoute(pathname: string, req: Request, ctx: Ctx, send: Send = (h, p, t) => promptAndConfirm(h, p, t), calls = voiceCalls): Promise<Response | null> {
  if (!pathname.startsWith("/api/voice/")) return null;

  if (pathname === "/api/voice/replies") {
    const denied = ctx.guard("read");
    if (denied) return denied;
    const q = new URL(req.url).searchParams;
    const key = q.get("pane") || repoRootOf(q.get("repo"));
    if (!key) return ctx.text("repo must be the root of a repository", 400);
    const id = q.get("call") ?? "";
    const list = (replies.get(key) ?? []).filter((r) => !r.only || r.only === id);
    const after = q.get("after");
    const ended = calls.ended(id);
    const fresh = after === null ? [] : list.filter((r) => r.seq > Number(after));
    if (id)
      for (const r of fresh)
        if (r.say && !r.handed && !r.by.includes(id)) {
          r.handed = true;
          step(calls, key, "handed", r.at);
        }
    // No cursor: the call just started — what was said before it is not for this call.
    return ctx.json({ cursor: list.at(-1)?.seq ?? seq, replies: fresh.map(({ at: _at, handed: _handed, only: _only, by, ...r }) => ({ ...r, ...(by.includes(id) && { said: true }) })), ...(ended && { ended }), pane: waiting.get(key)?.pane });
  }

  if (pathname === "/api/voice/journal" && req.method === "GET") {
    const denied = ctx.guard("read");
    if (denied) return denied;
    const q = new URL(req.url).searchParams;
    const target = q.get("pane") || (q.has("repo") ? repoRootOf(q.get("repo")) : "");
    if (target === null) return ctx.text("repo must be the root of a repository", 400);
    return ctx.json({ calls: readJournals(ctx.cfg.stateDir, calls.now(), target || undefined) });
  }

  if (pathname === "/api/voice/persona" && req.method === "GET") {
    const denied = ctx.guard("read");
    return denied ?? ctx.json({ ...(await loadVoiceSelf(ctx.cfg.stateDir)), limits: LIMITS });
  }

  if (req.method !== "POST") return null;
  const denied = ctx.guard("write"); // a call spends the operator's quota, an ask types into a pane
  if (denied) return denied;
  const b = await bodyOf(req);

  if (pathname === "/api/voice/persona") {
    if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("the voice's personality and memory are the operator's — an agent pane may not change them", 403);
    const why = await changeVoiceSelf(ctx.cfg.stateDir, b);
    return why ? ctx.text(why, 400) : ctx.json({ ...(await loadVoiceSelf(ctx.cfg.stateDir)), limits: LIMITS });
  }

  if (pathname === "/api/voice/reply") {
    // An agent speaks for itself only: the answer is filed under the pane its own header names.
    const pane = req.headers.get(PANE_HEADER)?.trim();
    const snap = ctx.engine.current();
    const me = pane && snap.bridge !== "disconnected" ? snap.agents.find((a) => a.paneId === pane) : undefined;
    if (!me) return ctx.text("only a live agent pane answers the voice", 403);
    const said = str(b.say);
    const say = unclosed(said); // a closing line alone still answers: the voice just has nothing to say
    const thinking = str(b.thinking);
    if (!said && !thinking) return ctx.text("say required", 400);
    // An orchestrator's answer also goes to its repo's call, which survives a renewal of its pane.
    const keys = [me.paneId, ...(me.cwd && findOrchestrator(snap, me.cwd) === me.paneId ? [repoPathOf(me.cwd) ?? me.cwd] : [])];
    for (const k of keys) {
      const w = waiting.get(k);
      // `more`: a first answer, the rest still owed — so the question to hang up warns, a nudge is not retyped,
      // and a turn that ends without it is still spoken from the pane, from here on.
      const more = !!w && !!said && b.more === true;
      if (say || thinking) file(calls, k, say, thinking, more);
      calls.note(k, "reply", say);
      if (!said) continue; // `thinking` alone is progress: the answer is still owed
      const at = w && step(calls, k, "reply", w.step);
      if (more) waiting.set(k, { ...w, at: at!, step: at!, worked: false, idleAt: undefined, reading: false });
      else waiting.delete(k);
    }
    return ctx.json({ ok: true });
  }

  if (pathname === "/api/voice/hangup") {
    calls.hangUp(str(b.call));
    return ctx.json({ ok: true });
  }

  const lang = langOf(b.lang);
  const t = TEXT[lang];
  const to = targetOf(ctx, str(b.pane), b.repo, lang);
  if (!to) return ctx.text("repo must be the root of a repository", 400);
  if (!to.repo) return ctx.text(t.gone, 409);
  const { repo } = to;

  if (pathname === "/api/voice/session") {
    const { key, liveCapMin, liveVoice } = await openAiSpeech(ctx);
    if (!key) return ctx.text(t.noKey, 503);
    const sdp = typeof b.sdp === "string" ? b.sdp : "";
    if (!sdp || sdp.length > MAX_SDP) return ctx.text("sdp required", 400);
    if (remainingSeconds(ctx.db, liveCapMin, calls.now(), calls) * 1000 <= WARN_MS) return ctx.text(capMessage(liveCapMin, lang), 429);
    const snap = ctx.engine.current();
    // A pane outside any card has no state on the board: its voice delegates everything, as before.
    const state = to.agent && !to.cardId ? undefined : (s: EngineSnapshot) => boardState(ctx.db, s, { repo, cardId: to.cardId }, lang);
    const told = snap.bridge === "disconnected" ? "" : (state?.(snap) ?? "");
    const history = await historyOf(ctx, to.agent ? to.key : snap.bridge === "disconnected" ? null : findOrchestrator(snap, repo), told.length);
    const upstream = await fetch(LIVE_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(liveSessionBody(repo, sdp, to.agent, liveVoice, history, await loadVoiceSelf(ctx.cfg.stateDir), lang, told)),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    const made = upstream?.ok ? ((await upstream.json().catch(() => null)) as { session?: { id?: string }; transport?: { sdp?: string } } | null) : null;
    const id = made?.session?.id;
    const answer = made?.transport?.sdp;
    if (!id || !answer) return ctx.text(`openai failed${upstream ? ` (${upstream.status})` : ""}`, 502);
    asked.delete(to.key); // a new call owes no yes to the last one
    refused.delete(to.key);
    if (!(await calls.open({ id, repo, key, db: ctx.db, capMin: liveCapMin, lang, stateDir: ctx.cfg.stateDir, target: to.key, owed: () => waiting.has(to.key), state, told, bridgeSays: b.bridgeSays === true }))) return ctx.text("openai failed (sideband)", 502);
    return ctx.json({ sdp: answer, call: id });
  }

  if (pathname === "/api/voice/ask") {
    const text = str(b.text);
    if (!text) return ctx.text("text required", 400);
    const operator = !req.headers.get(PANE_HEADER)?.trim();
    const question = (pending: boolean) => {
      asked.set(to.key, { at: Date.now(), pending });
      logHangup(to.key, pending ? "question posée (réponse attendue)" : "question posée");
      return { confirm: true, waiting: pending, say: pending ? t.doubtPending(who) : t.doubt };
    };
    const who = to.agent ? t.theAgent : t.theOrchestrator;
    const farewell = () => {
      asked.delete(to.key);
      refused.delete(to.key);
      const pending = waiting.has(to.key);
      logHangup(to.key, pending ? "au revoir (réponse attendue)" : "au revoir");
      return { hangup: true, waiting: pending, say: pending ? t.farewellPending(who) : t.farewell };
    };
    // Fewer than two turns of the operator's in the talk: the call opens, « salut » is a greeting.
    const opening = (str(b.talk).match(/^(Opérateur|Operator) ?:/gm)?.length ?? 0) < 2;
    const bye = operator ? goodbyeIn(text, lang, opening) : null;
    let notes: Awaited<ReturnType<typeof voiceNotes>> | null = null;
    // `answer`: what was said after the question; `text` may hold older words the voice never delegated.
    const answer = typeof b.answer === "string" ? str(b.answer) : text;
    if (operator && !b.ending && agreed(to.key, answer, lang)) {
      logHangup(to.key, "oui reçu");
      return ctx.json(farewell());
    }
    // Nothing but a goodbye: no question, nothing to judge, nothing to type.
    if (bye && !bye.rest) return ctx.json(farewell());
    let at = Date.now(); // overwritten by the « received » step before anything reads it
    // `ending`: words the voice did not delegate and that sound like a goodbye. It ends the call, asks, or
    // does nothing.
    if (b.ending) {
      if (!operator || hushed(to.key, text, lang)) return ctx.json({});
      logHangup(to.key, "demande vue, sans délégation");
      const { key } = await openAiSpeech(ctx);
      notes = key ? await voiceNotes({ key, stateDir: ctx.cfg.stateDir, project: basename(repo), text, talk: str(b.talk), endOnly: true, lang }) : null;
      if (!notes?.hangup) {
        logHangup(to.key, "écartée, pas une fin d'appel");
        return ctx.json({});
      }
      at = step(calls, to.key, "received");
    } else {
      // `confirm`: the phone's own check for a yes the voice did not delegate — it hangs up or does nothing.
      const stillOpen = b.confirm && (!operator || !answerIn(answer, lang));
      // Anything else the operator said closes the question.
      if (!stillOpen && asked.delete(to.key)) {
        if (answerIn(answer, lang) === "no") refused.set(to.key, Date.now());
        logHangup(to.key, "refus, ou réponse qui n'est pas un oui");
      }
      if (b.confirm) return ctx.json({});
      if (waiting.has(to.key) && isNudge(text, lang)) return ctx.json({ ok: true, waiting: true, say: t.stillWaiting });
    }
    // What concerns the voice itself (personality, memory) stops here; an agent's pane never gets to write it.
    if (!b.ending) {
      at = step(calls, to.key, "received");
      const { key } = await openAiSpeech(ctx);
      notes = key && operator ? await voiceNotes({ key, stateDir: ctx.cfg.stateDir, project: basename(repo), text, talk: str(b.talk), lang }) : null;
      if (notes) at = step(calls, to.key, "model", at);
    }
    if (notes?.hangup && hushed(to.key, text, lang)) {
      logHangup(to.key, "demande écartée, refus récent");
      Object.assign(notes, { hangup: false, ask: true }); // misread: the agent still has to hear it
    }
    // Asked once the agent has what it must hear: hanging up never drops a request, it only warns that its answer is due.
    let typed = false; // this request reached the agent: the phone announces it
    const done = () => {
      if (notes?.hangup) {
        // A goodbye the model agrees is one ends the call; without one, there is a doubt to lift.
        return ctx.json({ ok: true, ...(bye ? farewell() : question(waiting.has(to.key))) });
      }
      return ctx.json({ ok: true, waiting: waiting.has(to.key), ...(typed && { sent: true }), ...(notes && (notes.say || notes.thinking) ? { say: notes.say, thinking: notes.thinking } : {}) });
    };
    if (notes && !notes.ask) return done();
    const snap = ctx.engine.current();
    const pane = to.agent ? to.key : snap.bridge === "disconnected" ? null : findOrchestrator(snap, repo);
    if (!pane) return ctx.text(t.noOrchestrator, 409);
    // The prompt's Enter would answer whatever permission dialog a blocked agent has up.
    if (to.agent && snap.agents.find((a) => a.paneId === pane)?.status === "blocked") return ctx.text(t.blocked, 409);
    // Owed before the send: an agent may answer while the prompt is still being confirmed.
    const before = waiting.get(to.key);
    const owed: Owed = { pane, at: Date.now(), worked: false, step: at, history: ctx.history, lang };
    waiting.set(to.key, owed);
    const ok = await send(ctx.herdr, pane, vocalLine(notes?.hangup && bye ? bye.rest : text, ctx.cfg.port, lang));
    if (!ok) {
      if (waiting.get(to.key) === owed) before ? waiting.set(to.key, before) : waiting.delete(to.key);
      return ctx.text("the agent did not take the message", 502);
    }
    calls.note(to.key, "delegation", notes?.hangup && bye ? bye.rest : text);
    owed.step = step(calls, to.key, "typed", at);
    typed = true;
    return done();
  }
  return null;
}
