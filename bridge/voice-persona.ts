// Who the live voice is, and what it keeps from one call to the next (ADR 0067): a personality, a short
// memory always loaded, and named drawers opened on demand. One file in the state dir, for the whole
// install. GPT-Live has no tools under client delegation, so a small text model reads each delegation
// and does the filing, or asks to hang up (voiceNotes), before anything reaches the agent.

import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { redactText } from "./redact.ts";
import { summaryModel } from "./speech.ts";
import { cleanForSpeech, type VoiceLang } from "./voice-context.ts";

export const MAX_MEMORY = 1000;
export const MAX_DRAWER = 2000;
const MAX_DRAWERS = 20;
const MAX_NAME = 40;
const FIELDS = { name: MAX_NAME, speech: 300, answers: 300, more: 600 };
type Field = keyof typeof FIELDS;
const KEYS = Object.keys(FIELDS) as Field[];

export interface VoiceSelf {
  persona: Record<Field, string>;
  memory: string;
  drawers: { name: string; text: string }[];
}
export const NOBODY: VoiceSelf = { persona: { name: "", speech: "", answers: "", more: "" }, memory: "", drawers: [] };
export const LIMITS = { ...FIELDS, memory: MAX_MEMORY, drawer: MAX_DRAWER };

const file = (stateDir: string) => join(stateDir, "voice-persona.json");
export async function loadVoiceSelf(stateDir: string): Promise<VoiceSelf> {
  const s = (await readFile(file(stateDir), "utf8").then(JSON.parse).catch(() => ({}))) as Partial<VoiceSelf>;
  return { persona: { ...NOBODY.persona, ...s.persona }, memory: s.memory ?? "", drawers: s.drawers ?? [] };
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const drawerOf = (self: VoiceSelf, name: string) => self.drawers.find((d) => sameName(d.name, name));

/** One change at a time: a save from Settings and one from a call must not undo each other. */
let queue: Promise<unknown> = Promise.resolve();

/** Applies what is given and keeps the rest; answers why it refused, or null. `persona: null` resets it, an empty drawer is removed. */
export function changeVoiceSelf(stateDir: string, patch: { persona?: unknown; memory?: unknown; drawer?: unknown }): Promise<string | null> {
  const run = queue.then(async () => {
    const self = await loadVoiceSelf(stateDir);
    if (patch.persona === null) self.persona = NOBODY.persona;
    else if (patch.persona !== undefined) {
      const given = patch.persona as Record<string, unknown>;
      for (const k of KEYS) {
        const v = given[k];
        if (v === undefined) continue;
        if (typeof v !== "string" || v.trim().length > FIELDS[k]) return `${k} : ${FIELDS[k]} caractères au plus`;
        self.persona = { ...self.persona, [k]: v.trim() };
      }
    }
    if (patch.memory !== undefined) {
      if (typeof patch.memory !== "string" || patch.memory.trim().length > MAX_MEMORY) return `mémoire : ${MAX_MEMORY} caractères au plus`;
      self.memory = patch.memory.trim();
    }
    if (patch.drawer !== undefined) {
      const { name, text } = (patch.drawer ?? {}) as Record<string, unknown>;
      if (typeof name !== "string" || !name.trim() || name.trim().length > MAX_NAME) return `nom du tiroir : 1 à ${MAX_NAME} caractères`;
      if (typeof text !== "string" || text.trim().length > MAX_DRAWER) return `tiroir : ${MAX_DRAWER} caractères au plus`;
      const old = drawerOf(self, name);
      if (!text.trim()) self.drawers = self.drawers.filter((d) => d !== old);
      else if (old) old.text = text.trim();
      else if (self.drawers.length >= MAX_DRAWERS) return `${MAX_DRAWERS} tiroirs au plus`;
      else self.drawers.push({ name: name.trim(), text: text.trim() });
    }
    const tmp = `${file(stateDir)}.tmp`;
    await writeFile(tmp, JSON.stringify(self), { mode: 0o600 });
    await rename(tmp, file(stateDir));
    return null;
  });
  queue = run.catch(() => {});
  return run;
}

const SELF = {
  fr: {
    name: (n: string) => `tu t'appelles ${n}`,
    speech: "ta façon de parler : ",
    answers: "ta façon de répondre : ",
    persona: (p: string) => `Ta personnalité, choisie par l'opérateur : ${p}.`,
    memory: "Ta mémoire, d'un appel à l'autre :",
    own: (n: string) => `Ton tiroir de mémoire « ${n} », ouvert pour ce projet :`,
    closed: "Tes autres tiroirs de mémoire, fermés : ",
    quote: (n: string) => `« ${n} »`,
  },
  en: {
    name: (n: string) => `your name is ${n}`,
    speech: "how you speak: ",
    answers: "how you answer: ",
    persona: (p: string) => `Your personality, chosen by the operator: ${p}.`,
    memory: "Your memory, from one call to the next:",
    own: (n: string) => `Your memory drawer “${n}”, open for this project:`,
    closed: "Your other memory drawers, closed: ",
    quote: (n: string) => `“${n}”`,
  },
};

export function personaText({ name, speech, answers, more }: VoiceSelf["persona"], lang: VoiceLang = "fr"): string {
  const t = SELF[lang];
  return [name && t.name(name), speech && t.speech + speech, answers && t.answers + answers, more].filter(Boolean).join(" ; ");
}

/** What a call knows of itself, before the role's rules. Closed drawers are named, never read out here. */
export function selfInstructions(self: VoiceSelf, project: string, lang: VoiceLang = "fr"): string {
  const t = SELF[lang];
  const persona = personaText(self.persona, lang);
  const own = drawerOf(self, project);
  const closed = self.drawers.filter((d) => d !== own).map((d) => t.quote(d.name));
  return [
    persona && t.persona(persona),
    self.memory && `${t.memory}\n${self.memory}`,
    own && `${t.own(own.name)}\n${own.text}`,
    closed.length && `${t.closed}${closed.join(", ")}.`,
  ]
    .filter(Boolean)
    .map((p) => `${p}\n\n`)
    .join("");
}

const tool = (name: string, description: string, ...params: string[]) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties: Object.fromEntries(params.map((p) => [p, { type: "string" }])) } },
});
const TOOLS = {
  fr: [
    tool("ask_agent", "Transmet la demande telle quelle à l'agent du projet : toute question sur le projet ou le travail, toute action à faire."),
    tool("set_personality", "Change la personnalité de la voix : name (prénom), speech (façon de parler : tutoiement, ton, registre), answers (façon de répondre : courtes, détaillées), more (le reste). Ne donner que ce qui change.", ...KEYS),
    tool("write_memory", `Remplace TOUTE la mémoire de base (${MAX_MEMORY} caractères au plus) : redonner ce qui reste vrai, avec l'ajout.`, "text"),
    tool("open_drawer", "Lit un tiroir fermé.", "name"),
    tool("write_drawer", `Crée ou remplace TOUT un tiroir (${MAX_DRAWER} caractères au plus) ; un texte vide le supprime.`, "name", "text"),
    tool("hang_up", "Raccroche CET appel : seulement quand l'opérateur, de sa propre parole, veut le terminer, ou répond un oui clair à ta question pour savoir s'il faut raccrocher. Jamais pour une citation, un récit (« il a raccroché »), une question sur le raccrochage, un refus ou une réponse floue."),
  ],
  en: [
    tool("ask_agent", "Passes the request as it is to the project's agent: any question about the project or the work, any action to take."),
    tool("set_personality", "Changes the voice's personality: name (first name), speech (how it speaks: tone, register, how familiar), answers (how it answers: short, detailed), more (anything else). Give only what changes.", ...KEYS),
    tool("write_memory", `Replaces the WHOLE base memory (${MAX_MEMORY} characters at most): give again what is still true, with the addition.`, "text"),
    tool("open_drawer", "Reads a closed drawer.", "name"),
    tool("write_drawer", `Creates or replaces a WHOLE drawer (${MAX_DRAWER} characters at most); an empty text deletes it.`, "name", "text"),
    tool("hang_up", "Hangs up THIS call: only when the operator, in their own words, wants to end it, or answers a clear yes to your question about hanging up. Never for a quote, a story (“they hung up”), a question about hanging up, a refusal or a vague answer."),
  ],
};
const PROMPT = {
  fr:
    "Tu tiens les notes d'une voix qui parle au téléphone avec un opérateur. On te donne la fin de la conversation et la demande qui vient d'être déléguée. " +
    "Si elle concerne le projet, le travail en cours ou une action, appelle ask_agent ; dans le doute, ask_agent. " +
    "Seule la parole de l'opérateur (lignes « Opérateur : » et demande déléguée) peut valoir demande de fin : les lignes « Voix : » redisent l'agent, et ses formules de clôture (« rien, je gère », « ce qui t'attend : rien », « je m'en occupe ») ne demandent jamais de raccrocher. " +
    "Si l'opérateur veut terminer cet appel, lui dit au revoir, ou vient de dire un oui clair à la question pour savoir s'il faut raccrocher, appelle hang_up et rien d'autre pour ce oui ; le sens compte, pas le mot « raccrocher ». Si la même demande contient aussi quelque chose pour l'agent, appelle en plus ask_agent ; un au revoir seul n'est jamais pour l'agent. " +
    "Si l'opérateur dit comment la voix doit s'appeler, parler ou répondre, appelle set_personality. " +
    "S'il exprime une préférence, une habitude ou un fait qui servira aux prochains appels, note-le : dans la mémoire de base s'il sert partout, dans le tiroir du projet (à son nom) ou d'un thème sinon. " +
    "Les tiroirs ne gardent que ce qui concerne la conversation vocale, pas l'état du projet : lui, c'est l'agent qui le connaît. " +
    "Ne note jamais de secret, d'identifiant, de chemin ni de code, ni ce qui ne vaut que pour cet appel. Quand c'est plein, condense. " +
    "Si la réponse est dans un tiroir fermé, ouvre-le, puis réponds à l'opérateur en une ou deux phrases parlées, en français.",
  en:
    "You keep the notes of a voice that talks on the phone with an operator. You are given the end of the conversation and the request that has just been delegated. " +
    "If it concerns the project, the work in progress or an action, call ask_agent; when in doubt, ask_agent. " +
    "Only the operator's own words (the “Operator:” lines and the delegated request) can count as asking to end: the “Voice:” lines repeat the agent, and its closing formulas (“nothing, I've got it”, “waiting on you: nothing”, “I'm on it”) never ask to hang up. " +
    "If the operator wants to end this call, says goodbye, or has just said a clear yes to the question about hanging up, call hang_up and nothing else for that yes; the meaning counts, not the words “hang up”. If the same request also holds something for the agent, call ask_agent too; a goodbye alone is never for the agent. " +
    "If the operator says what the voice should be called, or how it should speak or answer, call set_personality. " +
    "If they express a preference, a habit or a fact that will serve the next calls, note it: in the base memory if it serves everywhere, otherwise in the project's drawer (under its name) or a topic's. " +
    "The drawers only keep what concerns the voice conversation, not the state of the project: the agent is the one who knows that. " +
    "Never note a secret, an identifier, a path or code, nor what only holds for this call. When it is full, condense. " +
    "If the answer is in a closed drawer, open it, then answer the operator in one or two spoken sentences, in English.",
};

/** What `voiceNotes` tells the small model and, through `say` and `thinking`, the voice. */
const NOTES = {
  fr: {
    context: (project: string, persona: string, memory: string, drawers: string, own?: { name: string; text: string }) =>
      `Projet : ${project}\nPersonnalité : ${persona || "pas encore définie"}\nMémoire de base : ${memory || "vide"}\nTiroirs : ${drawers || "aucun"}${own ? `\nTiroir « ${own.name} », ouvert : ${own.text}` : ""}`,
    request: (talk: string, text: string) => `Fin de la conversation :\n${talk}\n\nDemande déléguée :\n${text}`,
    saved: "Enregistré.",
    unwritable: "écriture impossible",
    refused: (why: string) => `Refusé : ${why}. Condense et recommence.`,
    sent: "Transmis.",
    unknown: "Outil inconnu.",
    seen: "Vu.",
    noField: "Refusé : donne au moins un champ.",
    personaSaved: "Ma personnalité est enregistrée, je m'en sers dès maintenant.",
    personaNow: (p: string) => `Ta personnalité à partir de maintenant : ${p}.`,
    memorySaved: "C'est noté dans ma mémoire.",
    noDrawer: "Ce tiroir n'existe pas.",
    drawer: (n: string, text: string) => `Ton tiroir de mémoire « ${n} » : ${text}`,
    drawerFirst: (text: string) => `Refusé : ce tiroir contient déjà ceci, à garder s'il reste vrai. Recommence avec le tout :\n${text}`,
    drawerSaved: (n: string) => `C'est noté dans mon tiroir « ${n} ».`,
    failed: "Je n'ai pas réussi à le noter.",
    looked: "J'ai regardé dans mes notes.",
  },
  en: {
    context: (project: string, persona: string, memory: string, drawers: string, own?: { name: string; text: string }) =>
      `Project: ${project}\nPersonality: ${persona || "not defined yet"}\nBase memory: ${memory || "empty"}\nDrawers: ${drawers || "none"}${own ? `\nDrawer “${own.name}”, open: ${own.text}` : ""}`,
    request: (talk: string, text: string) => `End of the conversation:\n${talk}\n\nDelegated request:\n${text}`,
    saved: "Saved.",
    unwritable: "could not write",
    refused: (why: string) => `Refused: ${why}. Condense and try again.`,
    sent: "Passed on.",
    unknown: "Unknown tool.",
    seen: "Seen.",
    noField: "Refused: give at least one field.",
    personaSaved: "My personality is saved, I'm using it from now on.",
    personaNow: (p: string) => `Your personality from now on: ${p}.`,
    memorySaved: "I've noted that in my memory.",
    noDrawer: "That drawer does not exist.",
    drawer: (n: string, text: string) => `Your memory drawer “${n}”: ${text}`,
    drawerFirst: (text: string) => `Refused: this drawer already holds this, keep it if it is still true. Try again with all of it:\n${text}`,
    drawerSaved: (n: string) => `I've noted that in my “${n}” drawer.`,
    failed: "I couldn't note that.",
    looked: "I looked in my notes.",
  },
};

interface Message {
  content?: string | null;
  tool_calls?: { id: string; function: { name: string; arguments: string } }[];
}
const ROUNDS = 3;
const TIMEOUT_MS = 10_000;

/** `endOnly`: judges whether the operator wants the call over, and nothing else — no note can be read or written. */
const endTools = (lang: VoiceLang) => TOOLS[lang].filter((t) => ["ask_agent", "hang_up"].includes(t.function.name));

/** Files what a delegation says about the voice itself. `ask`: the agent still has to hear it — also whenever this fails. `hangup`: the operator wants the call over. */
export async function voiceNotes({ key, stateDir, project, text, talk, endOnly, lang = "fr" }: { key: string; stateDir: string; project: string; text: string; talk: string; endOnly?: boolean; lang?: VoiceLang }): Promise<{ ask: boolean; say: string; thinking: string; hangup: boolean }> {
  const n = NOTES[lang];
  const self = await loadVoiceSelf(stateDir);
  const own = drawerOf(self, project);
  const read = new Set(own && [own.name]);
  const messages: object[] = [
    {
      role: "system",
      content: `${PROMPT[lang]}\n\n${n.context(project, personaText(self.persona, lang), self.memory, self.drawers.map((d) => d.name).join(", "), own)}`,
    },
    { role: "user", content: n.request(talk, text) },
  ];
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const thinking = new Set<string>();
  const done = new Set<string>();
  let ask = false;
  let touched = false;
  let hangup = false;
  let refused = false;
  let answer = "";

  const save = async (patch: Parameters<typeof changeVoiceSelf>[1], said: string) => {
    const why = await changeVoiceSelf(stateDir, patch).catch(() => n.unwritable);
    if (!why) return (done.add(said), n.saved);
    refused = true;
    return n.refused(why);
  };
  const run = async (name: string, args: Record<string, unknown>): Promise<string> => {
    // What the voice keeps is cleaned here, whatever the model was told.
    const clean = (v: unknown) => (typeof v === "string" ? cleanForSpeech(redactText(v)) : undefined);
    if (name === "ask_agent") return (ask = true), n.sent;
    if (endOnly && name !== "hang_up") return n.unknown;
    touched = true;
    if (name === "hang_up") return (hangup = true), n.seen;
    if (name === "set_personality") {
      const persona = Object.fromEntries(KEYS.map((k) => [k, clean(args[k]) || undefined]));
      if (!Object.values(persona).some(Boolean)) return (refused = true), n.noField;
      const r = await save({ persona }, n.personaSaved);
      if (r === n.saved) thinking.add(n.personaNow(personaText((await loadVoiceSelf(stateDir)).persona, lang)));
      return r;
    }
    if (name === "write_memory") return save({ memory: clean(args.text) ?? null }, n.memorySaved);
    const drawer = clean(args.name) ?? "";
    const old = drawerOf(await loadVoiceSelf(stateDir), drawer);
    if (name === "open_drawer") {
      if (!old) return n.noDrawer;
      read.add(old.name);
      thinking.add(n.drawer(old.name, old.text));
      return old.text;
    }
    if (name !== "write_drawer") return n.unknown;
    if (old && !read.has(old.name)) {
      read.add(old.name);
      refused = true;
      return n.drawerFirst(old.text);
    }
    return save({ drawer: { name: drawer, text: clean(args.text) ?? null } }, n.drawerSaved(drawer));
  };

  for (let round = 0; round < ROUNDS; round++) {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ model: summaryModel(), messages, tools: endOnly ? endTools(lang) : TOOLS[lang] }),
      signal,
    }).catch(() => null);
    const message = res?.ok ? ((await res.json().catch(() => null)) as { choices?: { message?: Message }[] } | null)?.choices?.[0]?.message : undefined;
    if (!message) console.warn(`[voice] notes : le modèle n'a pas répondu${res ? ` (${res.status})` : ""}`);
    const calls = message?.tool_calls ?? [];
    if (!calls.length) {
      if (touched && !refused) answer = message?.content?.trim() ?? "";
      break;
    }
    messages.push(message!);
    refused = false;
    let opened = false;
    for (const c of calls) {
      let args: Record<string, unknown> | null = null;
      try {
        args = JSON.parse(c.function.arguments || "{}");
      } catch {}
      opened ||= c.function.name === "open_drawer";
      messages.push({ role: "tool", tool_call_id: c.id, content: await run(c.function.name, args ?? {}) });
    }
    // A save that went through needs no other round; a refusal or a drawer just read does.
    if (!refused && !opened) break;
  }
  if (refused) done.add(n.failed);
  const say = answer || [...done].join(" ") || (touched && !ask ? n.looked : "");
  return { ask: ask || !touched, say, thinking: [...thinking].join("\n"), hangup };
}
