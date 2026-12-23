import { describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BoardDb } from "./db.ts";
import { announcesAction, REATTACH_MS, REATTACH_TRIES, remainingSeconds, SPOKEN_MS, STANDBY_HANGUP_MS, VoiceCalls, voiceCost, WARN_MS, type Sock } from "./voice-calls.ts";
import { JOURNAL_DIR, JOURNAL_MS, readJournals } from "./voice-journal.ts";

function rig() {
  let now = new Date(2026, 11, 2, 12).getTime();
  const timers: { at: number; fn: () => void; off: boolean }[] = [];
  const sent: { type: string; content?: string; delegation_id?: string | null }[] = [];
  let sock!: Sock;
  let refuse = false;
  const db = new BoardDb(":memory:", () => now);
  const calls = new VoiceCalls({
    now: () => now,
    after: (ms, fn) => {
      const t = { at: now + ms, fn, off: false };
      timers.push(t);
      return () => void (t.off = true);
    },
    connect: () => {
      sock = { send: (s: string) => void sent.push(JSON.parse(s)), close: () => {}, onopen: null, onmessage: null, onerror: null, onclose: null };
      queueMicrotask(() => (refuse ? sock.onclose?.() : sock.onopen?.()));
      return sock;
    },
  });
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const t = timers.filter((t) => !t.off && t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!t) break;
      t.off = true;
      now = t.at;
      t.fn();
    }
    now = end;
  };
  const emit = (ev: object) => sock.onmessage?.({ data: JSON.stringify(ev) });
  const open = (capMin = 30, id = "live_1") => calls.open({ id, repo: "/r", key: "k", db, capMin });
  return { calls, db, advance, emit, open, sent, now: () => now, types: () => sent.map((s) => s.type), 
    /** The sideband dies; `taken`: OpenAI takes the bridge again at once, else not before {@link accept}. */
    drop: async (taken = false) => {
      refuse = !taken;
      sock.onclose?.();
      await Bun.sleep(0);
    },
    accept: async () => {
      refuse = false;
      advance(REATTACH_MS);
      await Bun.sleep(0);
    },
    /** The session itself is over: every new attach is refused too. */
    gone: async () => {
      refuse = true;
      sock.onclose?.();
      for (let i = 0; i < REATTACH_TRIES; i++) {
        await Bun.sleep(0);
        advance(REATTACH_MS);
      }
      await Bun.sleep(0);
    },
  };
}

describe("comptage des appels", () => {
  it("journalise la durée donnée par OpenAI à la fermeture, rattachée au dépôt, en dollars", async () => {
    const r = rig();
    await r.open();
    r.emit({ type: "session.closed", usage: { seconds: 180, active_seconds: 120, paused_seconds: 60 } });
    expect(voiceCost(r.db, "/r", 0)).toEqual({ activeSeconds: 120, pausedSeconds: 60, usd: 0.12 });
    expect(voiceCost(r.db, "/other", 0)).toBeNull();
  });

  it("sans usage final, compte lui-même actif et veille (un appel commence en veille)", async () => {
    const r = rig();
    await r.open();
    r.advance(10_000);
    r.emit({ type: "session.resumed" });
    r.advance(30_000);
    r.emit({ type: "session.paused" });
    r.advance(20_000);
    await r.gone();
    const lost = ((REATTACH_TRIES - 1) * REATTACH_MS) / 1000;
    expect(voiceCost(r.db, "/r", 0)).toMatchObject({ activeSeconds: 30, pausedSeconds: 30 + lost });
    expect(r.calls.ended("live_1")).toBeDefined(); // the phone is told: nothing holds the cap any more
  });
});

describe("veille", () => {
  it("raccroche après 5 min de veille sans reprise, pas avant, et une reprise remet à zéro", async () => {
    const r = rig();
    await r.open();
    r.emit({ type: "session.resumed" });
    r.emit({ type: "session.paused" });
    r.advance(STANDBY_HANGUP_MS - 1000);
    r.emit({ type: "session.resumed" });
    r.advance(60_000);
    expect(r.types()).toEqual([]);
    r.emit({ type: "session.paused" });
    r.advance(STANDBY_HANGUP_MS);
    expect(r.types()).toEqual(["session.close"]);
    expect(r.calls.ended("live_1")).toContain("veille");
  });
});

describe("conversation sans session.resumed", () => {
  it("la parole prouve que l'appel est actif : pas de raccrochage, et les minutes sont actives", async () => {
    for (const type of ["session.input_transcript.delta", "session.output_transcript.delta", "session.delegation.created"]) {
      const r = rig();
      await r.open();
      for (let i = 0; i < 40; i++) {
        r.advance(10_000);
        r.emit({ type, delta: "oui" });
      }
      expect(r.types()).toEqual([]);
      await r.gone();
      expect(voiceCost(r.db, "/r", 0)).toMatchObject({ activeSeconds: 390 + ((REATTACH_TRIES - 1) * REATTACH_MS) / 1000, pausedSeconds: 10 });
    }
  });

  it("5 min de vraie veille raccrochent : jamais réveillé, ou après session.paused", async () => {
    const silent = rig();
    await silent.open();
    silent.advance(STANDBY_HANGUP_MS);
    expect(silent.types()).toEqual(["session.close"]);

    const r = rig();
    await r.open();
    r.emit({ type: "session.output_transcript.delta", delta: "bonjour" });
    r.emit({ type: "session.paused" });
    r.advance(STANDBY_HANGUP_MS - 1000);
    expect(r.types()).toEqual([]);
    r.advance(1000);
    expect(r.types()).toEqual(["session.close"]);
  });
});

describe("plafond du jour", () => {
  it("la voix prévient, puis le bridge raccroche au plafond ; plus aucun appel ce jour-là", async () => {
    const r = rig();
    await r.open(2);
    r.emit({ type: "session.resumed" });
    r.advance(120_000 - WARN_MS - 1000);
    expect(r.types()).toEqual([]);
    r.advance(1000);
    expect(r.types()).toEqual(["session.commentary.append"]);
    r.advance(WARN_MS);
    expect(r.types()).toEqual(["session.commentary.append", "session.close"]);
    expect(r.calls.ended("live_1")).toContain("Plafond de 2 min");
    r.emit({ type: "session.closed", usage: { active_seconds: 120, paused_seconds: 0 } });
    expect(remainingSeconds(r.db, 2, r.now(), r.calls)).toBe(0);
    expect(remainingSeconds(r.db, 2, r.now() + 86_400_000, r.calls)).toBe(120); // the next day
  });

  it("deux appels ouverts se partagent ce qui reste", async () => {
    const r = rig();
    await r.open(2, "a");
    await r.open(2, "b");
    r.advance(60_000);
    expect(r.types()).toContain("session.close");
  });
});

it("prévient et explique la fin dans la langue de l'appel", async () => {
  for (const [lang, warn, notice] of [["en", "Warn them now", "Daily limit of 1 voice minutes"], ["fr", "Préviens maintenant", "Plafond de 1 min"]] as const) {
    const r = rig();
    await r.calls.open({ id: lang, repo: "/r", key: "k", db: r.db, capMin: 1, lang });
    r.advance(60_000);
    expect(JSON.stringify(r.sent)).toContain(warn);
    expect(r.calls.ended(lang)).toContain(notice);
  }
});

describe("journal de l'appel et relance", () => {
  async function live(lang: "fr" | "en" = "fr") {
    const r = rig();
    const dir = mkdtempSync(join(tmpdir(), "voice-journal-"));
    await r.calls.open({ id: "live_j", repo: "/r", key: "k", db: r.db, capMin: 30, lang, stateDir: dir, target: "/r" });
    const turns = () => readJournals(dir, r.now(), "/r")[0]?.turns.map((t) => [t.who, t.text]);
    return { ...r, dir, turns, done: () => rmSync(dir, { recursive: true, force: true }) };
  }

  it("garde les deux côtés, chaque délégation et chaque réponse, dans l'ordre", async () => {
    const r = await live();
    r.emit({ type: "session.input_transcript.delta", delta: "Où en est " });
    r.emit({ type: "session.input_transcript.delta", delta: "le build ?" });
    r.advance(100);
    r.emit({ type: "session.delegation.created", delegation: { id: "d1" } });
    r.emit({ type: "session.output_transcript.delta", delta: "Je regarde." });
    r.advance(700); // the phone settles the words before it asks
    r.calls.note("/r", "delegation", "Où en est le build ?");
    r.advance(SPOKEN_MS);
    r.calls.note("/r", "reply", "Le build est vert.");
    r.calls.note("/other", "reply", "pas cet appel");
    expect(r.turns()).toEqual([
      ["operator", "Où en est le build ?"],
      ["voice", "Je regarde."],
      ["delegation", "Où en est le build ?"],
      ["reply", "Le build est vert."],
    ]);
    expect(r.types()).toEqual([]); // delegated: no nudge
    expect(readJournals(r.dir, r.now(), "/elsewhere")).toEqual([]);
    expect(readJournals(r.dir, r.now())).toHaveLength(1);
    const old = new Date(r.now() - JOURNAL_MS - 1000);
    utimesSync(join(r.dir, JOURNAL_DIR, "live_j.jsonl"), old, old);
    expect(readJournals(r.dir, r.now())).toEqual([]); // gone after 7 days
    expect(existsSync(join(r.dir, JOURNAL_DIR, "live_j.jsonl"))).toBe(false);
    r.done();
  });

  it("une annonce sans délégation relance la voix une seule fois par tour, et c'est journalisé", async () => {
    const r = await live();
    r.emit({ type: "session.input_transcript.delta", delta: "Et la PR ?" });
    r.emit({ type: "session.output_transcript.delta", delta: "Je vais chercher ça." });
    r.advance(SPOKEN_MS);
    expect(r.sent).toEqual([expect.objectContaining({ type: "session.instructions.append", delegation_id: null, content: expect.stringContaining("délègue-la maintenant") })]);
    r.emit({ type: "session.output_transcript.delta", delta: "Je vérifie." }); // still no delegation: not twice
    r.advance(SPOKEN_MS);
    expect(r.types()).toEqual(["session.instructions.append"]);
    expect(r.turns()?.map(([who]) => who)).toEqual(["operator", "voice", "nudge", "voice"]);
    r.emit({ type: "session.input_transcript.delta", delta: "Et les tests ?" }); // a new turn may be nudged again
    r.emit({ type: "session.output_transcript.delta", delta: "Je lui demande." });
    r.advance(SPOKEN_MS);
    expect(r.types()).toEqual(["session.instructions.append", "session.instructions.append"]);
    r.done();
  });

  it("pas de relance tant qu'une réponse est attendue ; hors attente, comme avant", async () => {
    const r = rig();
    let owed = true;
    await r.calls.open({ id: "live_o", repo: "/r", key: "k", db: r.db, capMin: 30, owed: () => owed });
    r.emit({ type: "session.output_transcript.delta", delta: "Je regarde toujours." });
    r.advance(SPOKEN_MS);
    expect(r.sent).toEqual([]);
    owed = false;
    r.emit({ type: "session.output_transcript.delta", delta: "Je vérifie." });
    r.advance(SPOKEN_MS);
    expect(r.types()).toEqual(["session.instructions.append"]);
  });

  it("relance dans la langue de l'appel ; une phrase sans annonce ne relance pas", async () => {
    const r = await live("en");
    r.emit({ type: "session.output_transcript.delta", delta: "Sure, the build is green." });
    r.advance(SPOKEN_MS);
    expect(r.sent).toEqual([]);
    r.emit({ type: "session.output_transcript.delta", delta: "Let me check that." });
    r.advance(SPOKEN_MS);
    expect(r.sent[0]?.content).toContain("delegate it now");
    r.done();
  });

  it("détecte les annonces d'action, en français et en anglais", () => {
    for (const s of ["Je regarde.", "Je vais chercher ça", "Je vérifie tout de suite", "Je lui demande.", "Je vais lui demander", "Laisse-moi voir", "Je jette un œil", "I'll check.", "Let me look into it", "I'm going to ask it", "I'm checking now", "I will find out"])
      expect([s, announcesAction(s)]).toEqual([s, true]);
    for (const s of ["Le build est vert.", "Il cherche encore.", "J'ai regardé, c'est bon.", "Salut", "Il dit qu'il va vérifier.", "It looked fine.", "Should I hang up?", "See you!"])
      expect([s, announcesAction(s)]).toEqual([s, false]);
  });
});

describe("la réponse remise par le bridge (ADR 0083)", () => {
  async function live(bridgeSays = true) {
    const r = rig();
    const dir = mkdtempSync(join(tmpdir(), "voice-say-"));
    await r.calls.open({ id: "live_s", repo: "/r", key: "k", db: r.db, capMin: 30, stateDir: dir, target: "/r", bridgeSays });
    r.emit({ type: "session.resumed" });
    const back: [string, object][] = [];
    const say = (text: string, thinking = "") => r.calls.deliver("/r", { say: text, thinking }, (call, part) => void back.push([call, part]));
    const ids = () => r.sent.map((s) => (s as { event_id?: string }).event_id);
    const steps = () => readJournals(dir, r.now(), "/r")[0]!.turns.filter((t) => t.who === "step").map((t) => [t.text, t.ms]);
    const heard = () => readJournals(dir, r.now(), "/r")[0]!.turns.filter((t) => t.who === "operator").map((t) => t.text);
    return { ...r, say, back, ids, steps, heard, done: () => rmSync(dir, { recursive: true, force: true }) };
  }

  it("part aussitôt sur la connexion du bridge, rattachée à la délégation, et la durée est journalisée à l'accusé", async () => {
    const r = await live();
    r.emit({ type: "session.delegation.created", delegation: { id: "d1" } });
    expect(r.say("Le build est vert.", "a".repeat(2000))).toEqual(["live_s"]);
    expect(r.sent.map((s) => [s.type, s.delegation_id, s.content!.length])).toEqual([
      ["session.thinking.append", "d1", 1500],
      ["session.thinking.append", "d1", 500],
      ["session.commentary.append", "d1", 18],
    ]);
    expect(new Set(r.ids()).size).toBe(3);
    expect(r.steps()).toEqual([]);
    r.advance(300);
    for (const id of r.ids()) r.emit({ type: "session.commentary.appended", client_event_id: id });
    expect(r.steps()).toEqual([["voiced", 300]]);
    await r.drop(); // acknowledged: nothing to say again
    expect(r.back).toEqual([]);
    r.done();
  });

  it("ne dit rien sur l'appel d'une app qui ne sait pas que le bridge parle, ni d'une autre cible", async () => {
    const old = await live(false);
    expect(old.say("Vert.")).toEqual([]);
    expect(old.sent).toEqual([]);
    old.done();
    const r = await live();
    expect(r.calls.deliver("/other", { say: "x", thinking: "" }, () => {})).toEqual([]);
    r.done();
  });

  it("refusée par OpenAI, elle revient au téléphone, une fois", async () => {
    const r = await live();
    r.say("Vert.");
    const error = { type: "error", error: { message: "no", client_event_id: r.ids()[0] } };
    r.emit(error);
    r.emit(error);
    expect(r.back).toEqual([["live_s", { say: "Vert.", thinking: "" }]]);
    r.done();
  });

  it("connexion perdue : ce qui n'est pas accusé et la suite reviennent au téléphone, l'appel continue, puis le bridge reprend", async () => {
    const r = await live();
    r.say("Première.");
    await r.drop();
    expect(r.back).toEqual([["live_s", { say: "Première.", thinking: "" }]]);
    expect(r.calls.ended("live_s")).toBeUndefined();
    expect(r.say("Deuxième.")).toEqual([]);
    await r.accept();
    expect(r.say("Troisième.")).toEqual(["live_s"]);
    expect(r.calls.ended("live_s")).toBeUndefined();
    r.done();
  });

  it("raccroché pendant la coupure : la fermeture part dès que la connexion revient", async () => {
    const r = await live();
    await r.drop();
    r.calls.hangUp("live_s", "fini");
    const before = r.types().length;
    await r.accept();
    expect(r.types().slice(before)).toEqual(["session.close"]);
    expect(r.calls.ended("live_s")).toBe("fini");
    r.done();
  });

  it("une reprise rejoue les dernières secondes : rien n'est compté deux fois", async () => {
    const r = await live();
    const ev = { type: "session.input_transcript.delta", event_id: "e1", delta: "Oui." };
    r.emit(ev);
    await r.drop(true);
    r.emit(ev);
    r.emit({ type: "session.output_transcript.delta", delta: "Bien." });
    expect(r.heard()).toEqual(["Oui."]);
    r.done();
  });
});
