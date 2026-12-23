import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { orchestratorLabel } from "./orchestrator.ts";
import { BoardDb } from "./db.ts";
import { VoiceCalls, voiceCost } from "./voice-calls.ts";
import { handleVoiceRoute, liveSessionBody, vocalLine, voiceFollow } from "./voice-live.ts";
import { cleanForSpeech, unclosed } from "./voice-context.ts";

const state = mkdtempSync(join(tmpdir(), "voice-"));
const repo = join(state, "app");
mkdirSync(join(repo, ".git"), { recursive: true });
const orch = { paneId: "p-orch", cwd: repo, workspaceId: "w1", workspaceLabel: orchestratorLabel(repo) };
let agents: object[] = [orch];
const typed: [string, string][] = [];
const db = new BoardDb(":memory:");
let sideband = "";
let bridgeSent: { type: string; content?: string; event_id?: string }[] = [];
let sock: { onmessage: ((e: { data: unknown }) => void) | null };
const calls = new VoiceCalls({
  now: Date.now,
  after: () => () => {},
  connect: (url) => {
    sideband = url;
    const s = { send: (d: string) => void bridgeSent.push(JSON.parse(d)), close: () => {}, onopen: null as null | (() => void), onmessage: null, onerror: null, onclose: null };
    queueMicrotask(() => s.onopen?.());
    return (sock = s);
  },
});
let history: object[] = [];
let asked = "";
const ctx = {
  history: async (pane: string) => ((asked = pane), Response.json({ available: true, entries: history })),
  db,
  guard: () => null,
  cfg: { stateDir: state, port: 8788 },
  engine: { current: () => ({ bridge: "connected", agents, shellPanes: [] }) },
  herdr: {},
  json: (d: unknown, s = 200) => Response.json(d, { status: s }),
  text: (t: string, s = 200) => new Response(t, { status: s }),
} as never;
const send = async (_: unknown, pane: string, text: string) => (typed.push([pane, text]), true);
const call = (path: string, body: object | null, headers: Record<string, string> = {}) =>
  handleVoiceRoute(path.split("?")[0]!, new Request(`http://x${path}`, body ? { method: "POST", body: JSON.stringify(body), headers } : { headers }), ctx, send, calls);
const keyFile = join(state, "openai-dictation.json");
const realFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  rmSync(state, { recursive: true, force: true });
});
beforeEach(() => {
  agents = [orch];
  typed.length = 0;
  history = [];
  asked = "";
  writeFileSync(keyFile, JSON.stringify({ key: "sk-test-12345" }));
});

describe("GPT-Live session", () => {
  it("opens the call with the chosen voice", async () => {
    writeFileSync(keyFile, JSON.stringify({ key: "sk-test-12345", liveVoice: "brise" }));
    let sent: any;
    globalThis.fetch = (async (_: unknown, init: RequestInit) => ((sent = JSON.parse(String(init.body))), new Response("{}", { status: 500 }))) as never;
    await call("/api/voice/session", { repo, sdp: "v=0" });
    expect(sent.session.audio.output.voice).toBe("brise");
  });
  it("hands the session what was said with the target, and asks for a bare « Salut » with no recap", async () => {
    writeFileSync(join(state, "voice-persona.json"), JSON.stringify({ persona: { name: "Léa" } }));
    let sent: any;
    globalThis.fetch = (async (_: unknown, init: RequestInit) => ((sent = JSON.parse(String(init.body))), new Response("{}", { status: 500 }))) as never;
    history = [{ uuid: "1", ts: "", role: "assistant", parts: [{ kind: "text", text: "L'inventaire tourne.\n\nRien, je gère." }] }];
    await call("/api/voice/session", { repo, sdp: "v=0" });
    expect(asked).toBe("p-orch");
    expect(sent.session.input[0]).toEqual({ type: "message", role: "assistant", content: [{ type: "output_text", text: "L'inventaire tourne." }] });
    expect(sent.session.input.at(-1).role).toBe("developer");
    expect(sent.session.input.at(-1).content[0].text).toContain("« Salut »");
    expect(sent.session.instructions).toContain("sans jamais les résumer");
    expect(sent.session.instructions).not.toContain("où vous en étiez");
  });
  it("says the same « Salut » when there is nothing to read", async () => {
    writeFileSync(join(state, "voice-persona.json"), JSON.stringify({ persona: { name: "Léa" } }));
    let sent: any;
    globalThis.fetch = (async (_: unknown, init: RequestInit) => ((sent = JSON.parse(String(init.body))), new Response("{}", { status: 500 }))) as never;
    await call("/api/voice/session", { repo, sdp: "v=0" });
    expect(sent.session.input).toHaveLength(2); // the board's state, then the opening
    expect(sent.session.input[0].content[0].text).toStartWith("État du board");
    expect(sent.session.input[1].content[0].text).toContain("« Salut »");
    expect(sent.session.instructions).not.toContain("derniers échanges");
  });
  it("builds a French, client-delegated gpt-live-1.1 session around the browser's offer", () => {
    const b = liveSessionBody("/g/app", "v=0 offer");
    expect(b.session).toMatchObject({ model: "gpt-live-1.1", audio: { output: { voice: "marin" } }, delegation: { type: "client" }, wake_policy: { type: "speech" }, idle_timeout_s: 20 });
    expect(b.session.instructions).toContain("orchestrateur de app");
    expect(b.session.instructions).toContain("délègue");
    expect(b.transport).toEqual({ type: "webrtc", sdp: "v=0 offer" });
  });

  it("relays the offer with the key and answers the SDP only — the key never comes back", async () => {
    let seen: { url: string; auth: string | null; body: { transport: { sdp: string } } } | null = null;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      seen = { url, auth: new Headers(init.headers).get("authorization"), body: JSON.parse(String(init.body)) };
      return Response.json({ session: { id: "live_1" }, transport: { type: "webrtc", sdp: "v=0 answer" } }, { status: 201 });
    }) as never;
    const r = (await call("/api/voice/session", { repo, sdp: "v=0 offer" }))!;
    expect(r.status).toBe(200);
    const text = await r.text();
    expect(JSON.parse(text)).toEqual({ sdp: "v=0 answer", call: "live_1" });
    expect(sideband).toBe("wss://api.openai.com/v1/live/sessions/live_1/attach");
    expect(text).not.toContain("sk-test");
    expect(seen!.url).toBe("https://api.openai.com/v1/live/sessions");
    expect(seen!.auth).toBe("Bearer sk-test-12345");
    expect(seen!.body.transport.sdp).toBe("v=0 offer");
  });

  it("is refused without a key, with a clear message", async () => {
    writeFileSync(keyFile, "{}");
    const prev = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    const r = (await call("/api/voice/session", { repo, sdp: "v=0" }))!;
    if (prev) process.env.OPENAI_API_KEY = prev;
    expect(r.status).toBe(503);
    expect(await r.text()).toContain("clé OpenAI");
  });

  it("refuses a call once the day's minutes are spent, without calling OpenAI", async () => {
    writeFileSync(keyFile, JSON.stringify({ key: "sk-test-12345", liveCapMin: 1 }));
    db.recordEvent(`repo:${repo}`, "voice.call", { activeSeconds: 40, pausedSeconds: 20 });
    let hit = false;
    globalThis.fetch = (async () => ((hit = true), new Response("", { status: 500 }))) as never;
    const r = (await call("/api/voice/session", { repo, sdp: "v=0" }))!;
    expect(r.status).toBe(429);
    expect(await r.text()).toContain("Plafond de 1 min");
    expect(hit).toBe(false);
    expect(voiceCost(db, repo, 0)).not.toBeNull();
  });
});

describe("delegation relay", () => {
  it("types the request into the repo's orchestrator, marked [vocal]", async () => {
    const r = (await call("/api/voice/ask", { repo, text: " où en est le lot ? " }))!;
    expect(r.status).toBe(200);
    expect(typed).toEqual([["p-orch", vocalLine("où en est le lot ?", 8788)]]);
  });

  it("says so when the repo has no orchestrator", async () => {
    agents = [];
    expect((await call("/api/voice/ask", { repo, text: "salut" }))!.status).toBe(409);
    expect(typed).toEqual([]);
  });

  it("takes the orchestrator's answer from its own pane and hands it to the browser once", async () => {
    const reply = await call("/api/voice/reply", { say: "Deux cartes mergées.", thinking: "lot 3 fini" }, { "x-herdwise-pane": "p-orch" });
    expect(reply!.status).toBe(200);
    const get = async (after: number) => (await (await call(`/api/voice/replies?repo=${encodeURIComponent(repo)}&after=${after}`, null))!.json()) as { replies: { seq: number; say: string; thinking: string }[] };
    const { replies } = await get(0);
    expect(replies.at(-1)).toMatchObject({ say: "Deux cartes mergées.", thinking: "lot 3 fini" });
    expect((await get(replies.at(-1)!.seq)).replies).toEqual([]);
  });

  it("refuses an answer from a pane that is no agent", async () => {
    expect((await call("/api/voice/reply", { say: "x" }, { "x-herdwise-pane": "p-other" }))!.status).toBe(403);
    expect((await call("/api/voice/reply", { say: "x" }))!.status).toBe(403);
  });
});

describe("any agent's view", () => {
  const worker = { paneId: "p-card", cwd: join(state, "wt"), workspaceId: "w2", workspaceLabel: "carte", agent: "claude", status: "working" };
  const card = db.createCard({ title: "Réparer le login", repoPath: repo });
  db.openSession({ cardId: card.id, paneId: "p-card", agentKind: "claude" });
  beforeEach(() => void (agents = [orch, worker]));

  it("names that agent and its card in the voice's instructions, and counts the call on the card's repo", async () => {
    let instructions = "";
    globalThis.fetch = (async (_: string, init: RequestInit) => {
      instructions = JSON.parse(String(init.body)).session.instructions;
      return Response.json({ session: { id: "live_2" }, transport: { sdp: "v=0 answer" } }, { status: 201 });
    }) as never;
    expect((await call("/api/voice/session", { pane: "p-card", sdp: "v=0" }))!.status).toBe(200);
    expect(instructions).toContain("l'agent claude de la carte « Réparer le login » (projet app)");
    expect(instructions).not.toContain("orchestrateur");
    calls.hangUp("live_2");
  });

  it("types the request into that agent's pane, even while it works", async () => {
    expect((await call("/api/voice/ask", { pane: "p-card", text: "où tu en es ?" }))!.status).toBe(200);
    expect(typed).toEqual([["p-card", vocalLine("où tu en es ?", 8788)]]);
  });

  it("types nothing into a gone or blocked agent", async () => {
    expect((await call("/api/voice/ask", { pane: "p-gone", text: "x" }))!.status).toBe(409);
    agents = [{ ...worker, status: "blocked" }];
    expect((await call("/api/voice/ask", { pane: "p-card", text: "x" }))!.status).toBe(409);
    expect(typed).toEqual([]);
  });

  it("takes the agent's answer for its own call only", async () => {
    const get = async (q: string) => ((await (await call(`/api/voice/replies?${q}&after=0`, null))!.json()) as { replies: { say: string }[] }).replies.map((r) => r.say);
    expect((await call("/api/voice/reply", { say: "Presque fini." }, { "x-herdwise-pane": "p-card" }))!.status).toBe(200);
    expect(await get("pane=p-card")).toEqual(["Presque fini."]);
    expect(await get(`repo=${encodeURIComponent(repo)}`)).not.toContain("Presque fini.");
  });
});

describe("an answer is owed", () => {
  const worker = (status: string) => ({ paneId: "p-w", cwd: join(state, "w2"), workspaceId: "w3", agent: "claude", status });
  const snap = () => ({ bridge: "connected", agents }) as never;
  const heard = async () => ((await (await call("/api/voice/replies?pane=p-w&after=0", null))!.json()) as { replies: { say: string; thinking: string; more?: boolean }[] }).replies;
  const ask = async (text: string) => (await (await call("/api/voice/ask", { pane: "p-w", text }))!.json()) as { waiting?: boolean; say?: string };
  const answer = (body: object) => call("/api/voice/reply", body, { "x-herdwise-pane": "p-w" });
  const wrote = (text: string, at = Date.now() + 1000) => ({ uuid: "u", ts: new Date(at).toISOString(), role: "assistant", parts: [{ kind: "text", text }] });
  beforeEach(async () => {
    agents = [worker("working")];
    writeFileSync(keyFile, "{}");
    await answer({ say: "ok" });
  });

  it("types a line that says how to answer, unread by the voice", () => {
    const line = vocalLine("où en est le lot ?", 9000);
    expect(line).toStartWith("[vocal] où en est le lot ?");
    expect(line).toContain('curl -s -X POST "http://127.0.0.1:${HERDWISE_PORT:-9000}/api/voice/reply"');
    expect(line).toContain('-H "x-herdwise-pane: ${HERDR_PANE_ID:-$HC_TERMINAL_ID}"');
    expect(line).not.toContain("\n");
    expect(cleanForSpeech(line)).toBe("où en est le lot ?");
  });

  it("speaks the pane's last message when the turn ends without a reply, once", async () => {
    expect((await ask("où en est le lot ?")).waiting).toBe(true);
    const before = (await heard()).length;
    history = [wrote("Vieux message.", Date.now() - 60_000), wrote("Deux cartes mergées, voir `bridge/x.ts`.")];
    await voiceFollow(snap());
    expect(await heard()).toHaveLength(before);
    agents = [worker("idle")];
    await voiceFollow(snap());
    await voiceFollow(snap());
    const after = (await heard()).slice(before);
    expect(after).toHaveLength(1);
    expect(after[0]!.say).toContain("Résume en 1 à 3 phrases");
    expect(after[0]!.say).toContain("Deux cartes mergées, voir.");
  });

  it("stays quiet when the route was answered, and keeps owing after progress alone", async () => {
    await ask("lance le lot");
    await answer({ thinking: "une carte sur deux" });
    expect((await ask("et alors ?")).waiting).toBe(true);
    await answer({ say: "Fini." });
    const before = (await heard()).length;
    agents = [worker("done")];
    history = [wrote("Texte du pane.")];
    await voiceFollow(snap());
    expect(await heard()).toHaveLength(before);
  });

  it("gives up with a word when the finished turn left nothing to read", async () => {
    await ask("lance le lot");
    const before = (await heard()).length;
    await voiceFollow(snap());
    agents = [worker("idle")];
    const now = Date.now();
    await voiceFollow(snap(), now);
    expect(await heard()).toHaveLength(before);
    await voiceFollow(snap(), now + 30_000);
    expect((await heard()).at(-1)!.say).toContain("sans répondre à la voix");
  });

  it("a first answer marked `more` is said and the second is still owed, then said too", async () => {
    expect(vocalLine("x", 1)).toContain('"more":true');
    expect(vocalLine("x", 1, "en")).toContain('"more":true');
    await ask("pourquoi le build est rouge ?");
    const before = (await heard()).length;
    await answer({ say: "Il est rouge, je cherche pourquoi.", more: true });
    expect((await heard()).slice(before)).toEqual([expect.objectContaining({ say: "Il est rouge, je cherche pourquoi.", more: true })]);
    expect(await ask("et alors ?")).toMatchObject({ waiting: true, say: expect.stringContaining("J'attends") });
    await answer({ say: "Un test a changé." });
    const second = (await heard()).slice(before);
    expect(second.map((r) => r.say)).toEqual(["Il est rouge, je cherche pourquoi.", "Un test a changé."]);
    expect(second[1]).not.toHaveProperty("more");
    agents = [worker("done")];
    history = [wrote("Texte du pane.")];
    await voiceFollow(snap(), Date.now() + 60_000);
    expect(await heard()).toHaveLength(before + 2);
  });

  it("speaks the pane when the promised second answer never comes, without the words before the first", async () => {
    await ask("pourquoi le build est rouge ?");
    history = [wrote("Je regarde le journal.", Date.now())];
    await Bun.sleep(5);
    await answer({ say: "Il est rouge, je cherche.", more: true });
    const before = (await heard()).length;
    await voiceFollow(snap());
    agents = [worker("idle")];
    await voiceFollow(snap());
    expect(await heard()).toHaveLength(before);
    history = [...history, wrote("Un test a changé.")];
    await voiceFollow(snap());
    expect((await heard()).slice(before).map((r) => r.say)).toEqual([expect.stringContaining("Un test a changé.")]);
  });

  it("`more` with nothing owed promises nothing to the phone", async () => {
    await answer({ say: "Au fait.", more: true });
    expect((await heard()).at(-1)).not.toHaveProperty("more");
  });

  for (const said of ["Et alors", "Toujours pas", "Ah t'as planté", "allô ? tu es là ?"])
    it(`does not send « ${said} » on as a new question`, async () => {
      await ask("où en est le lot ?");
      typed.length = 0;
      const nudged = await ask(said);
      expect(nudged).toMatchObject({ waiting: true, say: expect.stringContaining("J'attends") });
      expect(nudged).not.toHaveProperty("sent");
      expect(typed).toEqual([]);
    });

  it("sends a real question on, and a nudge when nothing is owed", async () => {
    expect(await ask("et alors, lance aussi le lot 2")).toMatchObject({ waiting: true, sent: true });
    await answer({ say: "ok" });
    await ask("et alors ?");
    expect(typed).toHaveLength(2);
  });
});

describe("the app's language", () => {
  const sessionFor = async (lang?: string) => {
    let sent: any;
    globalThis.fetch = (async (_: unknown, init: RequestInit) => ((sent = JSON.parse(String(init.body))), new Response("{}", { status: 500 }))) as never;
    writeFileSync(join(state, "voice-persona.json"), JSON.stringify({ persona: { name: "Léa" } }));
    await call("/api/voice/session", { repo, sdp: "v=0", lang });
    return sent.session as { instructions: string; input: { content: { text: string }[] }[] };
  };

  it("opens the call in English or in French, French when the phone says nothing known", async () => {
    const en = await sessionFor("en");
    expect(en.instructions).toContain("You speak English");
    expect(en.instructions).toContain("your name is Léa");
    expect(en.instructions).not.toContain("français");
    expect(en.input.at(-1)!.content[0]!.text).toContain("“Hi”");
    for (const lang of ["fr", undefined, "de"]) {
      const fr = await sessionFor(lang);
      expect(fr.instructions).toContain("Tu parles français");
      expect(fr.input.at(-1)!.content[0]!.text).toContain("« Salut »");
    }
  });

  it("asks the agent for a spoken answer in English, and keeps that order out of the ear", async () => {
    await call("/api/voice/ask", { repo, text: "where is the run?", lang: "en" });
    expect(typed).toEqual([["p-orch", vocalLine("where is the run?", 8788, "en")]]);
    expect(typed[0]![1]).toContain("spoken sentences in English");
    expect(cleanForSpeech(typed[0]![1])).toBe("where is the run?");
  });

  it("reads an English nudge and an English yes to the hang-up question", async () => {
    writeFileSync(keyFile, "{}");
    const ask = async (body: object) => (await (await call("/api/voice/ask", { repo, lang: "en", ...body }))!.json()) as { say?: string; hangup?: boolean; confirm?: boolean };
    await ask({ text: "where is the run?" });
    typed.length = 0;
    expect((await ask({ text: "Any news?" })).say).toContain("still waiting");
    expect(typed).toEqual([]);
    writeFileSync(keyFile, JSON.stringify({ key: "sk-test-12345" }));
    globalThis.fetch = (async () => Response.json({ choices: [{ message: { tool_calls: [{ id: "1", function: { name: "hang_up", arguments: "{}" } }] } }] })) as never;
    expect(await ask({ text: "okay, hang up", ending: true })).toMatchObject({ confirm: true, say: expect.stringContaining("should I hang up anyway?") });
    expect((await ask({ text: "yeah, go ahead please", confirm: true })).hangup).toBe(true);
  });

  it("drops the agent's closing « waiting on you: nothing »", () => {
    expect(unclosed("Two cards merged. Waiting on you: nothing, I've got it.")).toBe("Two cards merged.");
  });
});

describe("call journal and closing lines", () => {
  it("journals the delegation and the answer on the open call, readable by GET, never the closing line", async () => {
    globalThis.fetch = (async () => Response.json({ session: { id: "live_journal" }, transport: { sdp: "v=0 answer" } }, { status: 201 })) as never;
    expect((await call("/api/voice/session", { repo, sdp: "v=0" }))!.status).toBe(200);
    writeFileSync(keyFile, "{}"); // no key from here: no notes model, the request goes to the agent as is
    const prev = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    await call("/api/voice/ask", { repo, text: "et la PR ?" });
    if (prev) process.env.OPENAI_API_KEY = prev;
    await call("/api/voice/reply", { say: "La PR est verte.\n\nCe qui t'attend : la fusionner." }, { "x-herdwise-pane": "p-orch" });
    const get = async (q: string) => (await (await call(`/api/voice/journal${q}`, null))!.json()) as { calls: { call: string; turns: { who: string; text: string; ms?: number }[] }[] };
    const mine = (await get(`?repo=${encodeURIComponent(repo)}`)).calls.find((c) => c.call === "live_journal");
    expect(mine?.turns.map((t) => [t.who, t.text])).toEqual([
      ["step", "received"],
      ["delegation", "et la PR ?"],
      ["step", "typed"],
      ["reply", "La PR est verte."],
      ["step", "reply"],
    ]);
    // Handed to the phone once, whatever it polls again.
    const poll = () => call(`/api/voice/replies?repo=${encodeURIComponent(repo)}&after=0&call=live_journal`, null);
    await poll();
    await poll();
    const steps = (await get("")).calls.find((c) => c.call === "live_journal")!.turns.filter((t) => t.who === "step");
    expect(steps.map((t) => t.text).slice(0, 3)).toEqual(["received", "typed", "reply"]);
    expect(steps.filter((t) => t.text === "handed").length).toBeGreaterThan(0);
    const handed = steps.length;
    await poll();
    expect((await get("")).calls.find((c) => c.call === "live_journal")!.turns.filter((t) => t.who === "step")).toHaveLength(handed);
    expect(steps.slice(1).every((t) => typeof t.ms === "number" && t.ms >= 0)).toBe(true);
    expect((await get("")).calls.some((c) => c.call === "live_journal")).toBe(true);
    expect((await get("?pane=p-nobody")).calls).toEqual([]);
    calls.hangUp("live_journal");
  });

  it("times the small model when it ran", async () => {
    globalThis.fetch = (async (u: string) =>
      u.includes("chat/completions")
        ? Response.json({ choices: [{ message: { tool_calls: [{ id: "1", function: { name: "ask_agent", arguments: "{}" } }] } }] })
        : Response.json({ session: { id: "live_model" }, transport: { sdp: "v=0 answer" } }, { status: 201 })) as never;
    await call("/api/voice/session", { repo, sdp: "v=0" });
    await call("/api/voice/ask", { repo, text: "pourquoi ?" });
    const { calls: all } = (await (await call("/api/voice/journal", null))!.json()) as { calls: { call: string; turns: { who: string; text: string }[] }[] };
    expect(all.find((c) => c.call === "live_model")!.turns.filter((t) => t.who === "step").map((t) => t.text)).toEqual(["received", "model", "typed"]);
    calls.hangUp("live_model");
  });

  it("a reply that is only a closing line closes the wait and says nothing", async () => {
    await call("/api/voice/ask", { repo, text: "tu fais quoi ?" });
    const r = await call("/api/voice/reply", { say: "Rien, je gère." }, { "x-herdwise-pane": "p-orch" });
    expect(r!.status).toBe(200);
    const { replies } = (await (await call(`/api/voice/replies?repo=${encodeURIComponent(repo)}&after=0`, null))!.json()) as { replies: { say: string }[] };
    expect(replies.some((x) => /je gère/.test(x.say))).toBe(false);
  });

  it("tells the voice to word a wait itself, once, inventing nothing, in both languages", () => {
    const fr = liveSessionBody(repo, "v=0").session.instructions;
    expect(fr).toContain("Point d'attente");
    expect(fr).toContain("n'invente aucun avancement");
    const en = liveSessionBody(repo, "v=0", undefined, "marin", [], undefined, "en").session.instructions;
    expect(en).toContain("Waiting update");
    expect(en).toContain("never invent progress");
  });

  it("tells the voice never to say the closing lines, nor to announce without delegating, in both languages", () => {
    expect(liveSessionBody(repo, "v=0").session.instructions).toContain("Ne dis jamais les formules de clôture");
    expect(liveSessionBody(repo, "v=0").session.instructions).toContain("sans déléguer dans la même réponse");
    expect(liveSessionBody(repo, "v=0", undefined, "marin", [], undefined, "en").session.instructions).toContain("Never say the agent's written closing lines");
  });
});

describe("the bridge hands the answer to the voice itself (ADR 0083)", () => {
  const open = async (id: string, bridgeSays?: boolean) => {
    globalThis.fetch = (async () => Response.json({ session: { id }, transport: { sdp: "v=0 answer" } }, { status: 201 })) as never;
    await call("/api/voice/session", { repo, sdp: "v=0", bridgeSays });
    const { cursor } = (await (await call(`/api/voice/replies?repo=${encodeURIComponent(repo)}&call=${id}`, null))!.json()) as { cursor: number };
    bridgeSent = [];
    return async () => ((await (await call(`/api/voice/replies?repo=${encodeURIComponent(repo)}&after=${cursor}&call=${id}`, null))!.json()) as { replies: object[] }).replies;
  };
  const answer = (say: string) => call("/api/voice/reply", { say }, { "x-herdwise-pane": "p-orch" });
  const steps = async (id: string) =>
    ((await (await call("/api/voice/journal", null))!.json()) as { calls: { call: string; turns: { who: string; text: string }[] }[] }).calls.find((c) => c.call === id)!.turns.filter((t) => t.who === "step").map((t) => t.text);

  it("at once, and the phone is told it is said", async () => {
    const polled = await open("live_says", true);
    await answer("La PR est verte.");
    expect(bridgeSent).toEqual([expect.objectContaining({ type: "session.commentary.append", content: "La PR est verte." })]);
    expect(await polled()).toEqual([expect.objectContaining({ say: "La PR est verte.", said: true })]);
    sock.onmessage!({ data: JSON.stringify({ type: "session.commentary.appended", client_event_id: bridgeSent[0]!.event_id }) });
    expect(await steps("live_says")).toEqual(["voiced"]);
    calls.hangUp("live_says");
  });

  it("refused by OpenAI, it is left to the phone — of that call only", async () => {
    const polled = await open("live_refused", true);
    await answer("Vert.");
    sock.onmessage!({ data: JSON.stringify({ type: "error", error: { client_event_id: bridgeSent[0]!.event_id } }) });
    const got = await polled();
    expect(got).toHaveLength(2);
    expect(got[1]).toMatchObject({ say: "Vert." });
    expect(got[1]).not.toHaveProperty("said");
    const { replies } = (await (await call(`/api/voice/replies?repo=${encodeURIComponent(repo)}&after=0&call=other`, null))!.json()) as { replies: { say: string }[] };
    expect(replies.filter((r) => r.say === "Vert.")).toHaveLength(1);
    calls.hangUp("live_refused");
  });

  it("an app cached from before says it itself: the bridge stays quiet", async () => {
    const polled = await open("live_cached");
    await answer("Vert.");
    expect(bridgeSent).toEqual([]);
    const got = await polled();
    expect(got).toHaveLength(1);
    expect(got[0]).not.toHaveProperty("said");
    expect(await steps("live_cached")).toEqual(["handed"]);
    calls.hangUp("live_cached");
  });
});
