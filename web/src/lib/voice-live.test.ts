import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setPreference } from "@/i18n";
import { addTickPull } from "@/lib/tick";
import { knownAgentSaid } from "@/lib/loaders";
import { startLiveCall } from "@/lib/voice-live";
import { server } from "@/test/setup";

vi.mock("@/lib/tick", () => ({ addTickPull: vi.fn(() => () => {}) }));
vi.mock("@/lib/loaders", () => ({ knownAgentSaid: vi.fn() }));

// Les scénarios ci-dessous sont dits en français.
beforeEach(() => setPreference("fr"));
afterEach(() => {
  vi.unstubAllGlobals();
  setPreference("en");
});

describe("micro coupé pendant l'appel", () => {
  it("coupe la piste et envoie session.input_audio.mute puis unmute à GPT-Live", async () => {
    const sent: { type: string; event_id: string }[] = [];
    const track = { enabled: true, stop: () => {} };
    vi.stubGlobal("Audio", class {});
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [track] }) } });
    vi.stubGlobal(
      "RTCPeerConnection",
      class {
        addTrack() {}
        createDataChannel = () => ({ readyState: "open", send: (s: string) => void sent.push(JSON.parse(s)) });
        createOffer = async () => ({ sdp: "o" });
        setLocalDescription = async () => {};
        setRemoteDescription = async () => {};
        close() {}
      },
    );
    server.use(
      http.post("*/api/voice/session", () => HttpResponse.json({ sdp: "a", call: "c" })),
      http.get("*/api/voice/replies", () => HttpResponse.json({ cursor: 0, replies: [] })),
      http.post("*/api/voice/hangup", () => HttpResponse.json({})),
    );
    const call = await startLiveCall({ repo: "/g/app" }, { onLine: () => {}, onLive: () => {}, onStandby: () => {}, onThinking: () => {}, onEnd: () => {} });
    call.setMuted(true);
    expect(track.enabled).toBe(false);
    call.setMuted(false);
    expect(track.enabled).toBe(true);
    expect(sent.map((e) => e.type)).toEqual(["session.input_audio.mute", "session.input_audio.unmute"]);
    expect(sent.every((e) => e.event_id)).toBe(true);
    call.hangUp();
  });
});

describe("raccroché demandé par la voix", () => {
  it("ferme la session, coupe le micro, fait compter les minutes et signale la fin", async () => {
    const sent: { type: string }[] = [];
    const posted: unknown[] = [];
    const stop = vi.fn();
    let dc: { onmessage?: (e: { data: string }) => void } = {};
    vi.stubGlobal("Audio", class {});
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ enabled: true, stop }] }) } });
    vi.stubGlobal(
      "RTCPeerConnection",
      class {
        addTrack() {}
        createDataChannel = () => (dc = { readyState: "open", send: (s: string) => void sent.push(JSON.parse(s)) } as typeof dc);
        createOffer = async () => ({ sdp: "o" });
        setLocalDescription = async () => {};
        setRemoteDescription = async () => {};
        close() {}
      },
    );
    server.use(
      http.post("*/api/voice/session", () => HttpResponse.json({ sdp: "a", call: "c" })),
      http.get("*/api/voice/replies", () => HttpResponse.json({ cursor: 0, replies: [] })),
      http.post("*/api/voice/ask", () => HttpResponse.json({ ok: true, hangup: true, say: "situation" })),
      http.post("*/api/voice/hangup", async ({ request }) => (posted.push(await request.json()), HttpResponse.json({}))),
    );
    const onEnd = vi.fn();
    await startLiveCall({ repo: "/g/app" }, { onLine: () => {}, onLive: () => {}, onStandby: () => {}, onThinking: () => {}, onEnd });
    dc.onmessage!({ data: JSON.stringify({ type: "session.input_transcript.delta", delta: "oui" }) });
    dc.onmessage!({ data: JSON.stringify({ type: "session.delegation.created", delegation: { id: "d" } }) });
    await vi.waitFor(() => expect(posted).toEqual([{ call: "c" }]), { timeout: 4000 });
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(undefined, undefined);
    expect(stop).toHaveBeenCalled();
    expect(sent.map((e) => e.type)).toEqual(["session.commentary.append", "session.close"]);
  });
});

describe("un oui que la voix ne délègue pas", () => {
  it("est envoyé au bridge une fois la question dite, et raccroche", async () => {
    const asks: { text: string; confirm?: boolean }[] = [];
    let dc: { onmessage?: (e: { data: string }) => void } = {};
    vi.stubGlobal("Audio", class {});
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ enabled: true, stop: () => {} }] }) } });
    vi.stubGlobal(
      "RTCPeerConnection",
      class {
        addTrack() {}
        createDataChannel = () => (dc = { readyState: "open", send: () => {} } as typeof dc);
        createOffer = async () => ({ sdp: "o" });
        setLocalDescription = async () => {};
        setRemoteDescription = async () => {};
        close() {}
      },
    );
    server.use(
      http.post("*/api/voice/session", () => HttpResponse.json({ sdp: "a", call: "c" })),
      http.get("*/api/voice/replies", () => HttpResponse.json({ cursor: 0, replies: [] })),
      http.post("*/api/voice/ask", async ({ request }) => {
        const b = (await request.json()) as { text: string; confirm?: boolean };
        asks.push({ text: b.text, confirm: b.confirm });
        return HttpResponse.json(b.confirm ? { hangup: true } : { say: "Je raccroche ?", confirm: true });
      }),
      http.post("*/api/voice/hangup", () => HttpResponse.json({})),
    );
    const onEnd = vi.fn();
    await startLiveCall({ repo: "/g/app" }, { onLine: () => {}, onLive: () => {}, onStandby: () => {}, onThinking: () => {}, onEnd });
    const event = (type: string, more: object = {}) => dc.onmessage!({ data: JSON.stringify({ type, ...more }) });
    event("session.input_transcript.delta", { delta: "raccroche" });
    event("session.delegation.created", { delegation: { id: "d" } });
    await vi.waitFor(() => expect(asks).toHaveLength(1), { timeout: 3000 });
    await new Promise((r) => setTimeout(r, 50)); // the answer lands
    event("session.input_transcript.delta", { delta: " s'il te plaît" }); // late tail of the request: not an answer
    event("session.output_transcript.delta", { delta: "Tu veux que je raccroche ?" });
    event("session.input_transcript.delta", { delta: " Oui." });
    await vi.waitFor(() => expect(onEnd).toHaveBeenCalledExactlyOnceWith(undefined, undefined), { timeout: 5000 });
    expect(asks[1]).toEqual({ text: "Oui.", confirm: true });
  }, 12_000);
});

describe("pendant que l'agent cherche", () => {
  it("annonce la demande, se tait, un seul signe de vie, reprend au nouveau ; rien à annoncer si la réponse arrive vite", async () => {
    const sent: { type: string; content: string }[] = [];
    const thought: boolean[] = [];
    let dc: { onmessage?: (e: { data: string }) => void } = {};
    let pull = async () => {};
    vi.mocked(addTickPull).mockImplementation((fn) => ((pull = async () => void (await fn())), () => {}));
    vi.stubGlobal("Audio", class {});
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ enabled: true, stop: () => {} }] }) } });
    vi.stubGlobal(
      "RTCPeerConnection",
      class {
        addTrack() {}
        createDataChannel = () => (dc = { readyState: "open", send: (s: string) => void sent.push(JSON.parse(s)) } as typeof dc);
        createOffer = async () => ({ sdp: "o" });
        setLocalDescription = async () => {};
        setRemoteDescription = async () => {};
        close() {}
      },
    );
    let replies: { say: string; thinking: string; more?: boolean }[] = [];
    let answer: object = { ok: true, waiting: true, sent: true };
    // The sentence the agent had said before the request: not its activity on this one.
    vi.mocked(knownAgentSaid).mockReturnValue("Phrase d'avant.");
    server.use(
      http.post("*/api/voice/session", () => HttpResponse.json({ sdp: "a", call: "c" })),
      http.get("*/api/voice/replies", () => HttpResponse.json({ cursor: 0, replies, pane: "p-orch" })),
      http.post("*/api/voice/ask", () => HttpResponse.json(answer)),
      http.post("*/api/voice/hangup", () => HttpResponse.json({})),
    );
    const call = await startLiveCall({ repo: "/g/app" }, { onLine: () => {}, onLive: () => {}, onStandby: () => {}, onThinking: (t) => void thought.push(t), onEnd: () => {} });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const spoken = () => sent.filter((e) => e.type === "session.commentary.append").map((e) => e.content);
    dc.onmessage!({ data: JSON.stringify({ type: "session.input_transcript.delta", delta: "où en est le lot ?" }) });
    dc.onmessage!({ data: JSON.stringify({ type: "session.delegation.created", delegation: { id: "d" } }) });
    const announced = "Point d'attente. Demandé : « où en est le lot ? ». La réponse peut prendre un moment.";
    await vi.advanceTimersByTimeAsync(2_000);
    expect(spoken()).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(spoken()).toEqual([announced]);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(spoken()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(spoken().slice(1)).toEqual(["Point d'attente. Demandé : « où en est le lot ? ». Depuis 1 min. Rien de nouveau de l'agent."]);
    await vi.advanceTimersByTimeAsync(180_000);
    expect(spoken()).toHaveLength(2);
    replies = [{ say: "", thinking: "2 cartes sur 3" }];
    await pull();
    replies = [];
    await vi.advanceTimersByTimeAsync(20_000);
    expect(spoken()).toHaveLength(3);
    expect(spoken()[2]).toContain("Activité de l'agent : 2 cartes sur 3");
    // Without a `thinking`, its newest sentence in the snapshot, told once.
    vi.mocked(knownAgentSaid).mockReturnValue("Je relis les tests.");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(spoken()).toHaveLength(4);
    expect(spoken()[3]).toContain("Activité de l'agent : Je relis les tests.");
    expect(knownAgentSaid).toHaveBeenLastCalledWith("p-orch");
    // A first answer with more to come is said, and the wait goes on: nothing to add until there is news.
    replies = [{ say: "Il en reste une.", thinking: "", more: true }];
    await pull();
    replies = [];
    await vi.advanceTimersByTimeAsync(180_000);
    expect(spoken().slice(4)).toEqual(["Il en reste une."]);
    expect(thought.at(-1)).toBe(true);
    replies = [{ say: "C'est fini.", thinking: "" }];
    await pull();
    replies = [];
    await vi.advanceTimersByTimeAsync(60_000);
    expect(spoken().slice(5)).toEqual(["C'est fini."]);
    expect(thought.at(-1)).toBe(false);
    // An answer that comes at once: no announcement.
    dc.onmessage!({ data: JSON.stringify({ type: "session.input_transcript.delta", delta: "et la PR ?" }) });
    dc.onmessage!({ data: JSON.stringify({ type: "session.delegation.created", delegation: { id: "e" } }) });
    await vi.advanceTimersByTimeAsync(1_000);
    replies = [{ say: "Mergée.", thinking: "" }];
    await pull();
    replies = [];
    await vi.advanceTimersByTimeAsync(90_000);
    expect(spoken().slice(6)).toEqual(["Mergée."]);
    // A second request while the first is owed is announced too, and cited from then on.
    const request = async (delta: string, ms: number) => {
      dc.onmessage!({ data: JSON.stringify({ type: "session.input_transcript.delta", delta }) });
      dc.onmessage!({ data: JSON.stringify({ type: "session.delegation.created", delegation: { id: delta } }) });
      await vi.advanceTimersByTimeAsync(ms);
    };
    const announce = (asked: string) => `Point d'attente. Demandé : « ${asked} ». La réponse peut prendre un moment.`;
    await request("les tests ?", 5_000);
    await request("et le build ?", 5_000);
    expect(spoken().slice(7)).toEqual([announce("les tests ?"), announce("et le build ?")]);
    // A nudge, or an answer given at once, neither replaces it nor is announced.
    answer = { ok: true, waiting: true, say: "J'attends encore." };
    await request("et alors ?", 5_000);
    answer = { ok: true, waiting: true, thinking: "tiroir" };
    await request("mes préférences ?", 5_000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(spoken().slice(9)).toEqual(["J'attends encore.", "Point d'attente. Demandé : « et le build ? ». Depuis 1 min. Rien de nouveau de l'agent."]);
    // Transmitted, but answered before the announcement is due: nothing to announce.
    answer = { ok: true, waiting: true, sent: true };
    await request("le lint ?", 1_000);
    replies = [{ say: "Propre.", thinking: "" }];
    await pull();
    replies = [];
    await vi.advanceTimersByTimeAsync(90_000);
    expect(spoken().slice(11)).toEqual(["Propre."]);
    call.hangUp();
    vi.useRealTimers();
  });
});

describe("une fin d'appel que la voix ne délègue pas", () => {
  type Ask = { text: string; ending?: boolean; confirm?: boolean; answer?: string };
  /** A live call against a bridge that asks on `ending` when `wants`, and hangs up on a yes. */
  async function open(wants = true) {
    const asks: Ask[] = [];
    const sent: { type: string; content?: string; delegation_id?: string | null }[] = [];
    let dc: { onmessage?: (e: { data: string }) => void } = {};
    vi.stubGlobal("Audio", class {});
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ enabled: true, stop: () => {} }] }) } });
    vi.stubGlobal(
      "RTCPeerConnection",
      class {
        addTrack() {}
        createDataChannel = () => (dc = { readyState: "open", send: (s: string) => void sent.push(JSON.parse(s)) } as typeof dc);
        createOffer = async () => ({ sdp: "o" });
        setLocalDescription = async () => {};
        setRemoteDescription = async () => {};
        close() {}
      },
    );
    server.use(
      http.post("*/api/voice/session", () => HttpResponse.json({ sdp: "a", call: "c" })),
      http.get("*/api/voice/replies", () => HttpResponse.json({ cursor: 0, replies: [] })),
      http.post("*/api/voice/ask", async ({ request }) => {
        const b = (await request.json()) as Ask;
        asks.push(b);
        if (b.ending) return HttpResponse.json(wants ? { say: "Je raccroche ?", confirm: true } : {});
        return HttpResponse.json(/^oui\.?$/i.test((b.answer ?? b.text).trim()) ? { hangup: true } : {});
      }),
      http.post("*/api/voice/hangup", () => HttpResponse.json({})),
    );
    const onEnd = vi.fn();
    const call = await startLiveCall({ repo: "/g/app" }, { onLine: () => {}, onLive: () => {}, onStandby: () => {}, onThinking: () => {}, onEnd });
    const event = (type: string, more: object = {}) => dc.onmessage!({ data: JSON.stringify({ type, ...more }) });
    return {
      asks,
      sent,
      onEnd,
      call,
      you: (delta: string) => event("session.input_transcript.delta", { delta }),
      voice: (delta: string) => event("session.output_transcript.delta", { delta }),
      delegate: () => event("session.delegation.created", { delegation: { id: "d" } }),
      asked: () => vi.waitFor(() => expect(sent.filter((e) => e.content === "Je raccroche ?")).toHaveLength(1), { timeout: 4000 }),
    };
  }
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("« raccroche », aucune délégation, question, « oui » : l'appel se ferme", async () => {
    const c = await open();
    c.you("Raccroche.");
    await c.asked();
    expect(c.sent[0]!.delegation_id).toBeNull();
    c.voice("Je raccroche ?");
    c.you(" Oui.");
    await vi.waitFor(() => expect(c.onEnd).toHaveBeenCalledExactlyOnceWith(undefined, undefined), { timeout: 5000 });
    expect(c.asks.map((a) => [a.text, !!a.ending, !!a.confirm])).toEqual([
      ["Raccroche.", true, false],
      ["Oui.", false, true],
    ]);
  }, 12_000);

  it("un « oui » délégué n'est jugé que sur les mots dits après la question", async () => {
    const c = await open();
    c.you("Il fait beau. Tu peux raccrocher s'il te plaît");
    await c.asked();
    c.you(" merci");
    c.voice("Je raccroche ?");
    c.you(" Oui.");
    c.delegate();
    await vi.waitFor(() => expect(c.onEnd).toHaveBeenCalledOnce(), { timeout: 5000 });
    expect(c.asks.at(-1)).toMatchObject({ answer: " Oui." });
  }, 12_000);

  it("un « non » laisse l'appel ouvert, et « raccroche » redemande ensuite", async () => {
    const c = await open();
    c.you("Raccroche.");
    await c.asked();
    c.voice("Je raccroche ?");
    c.you(" Non.");
    await vi.waitFor(() => expect(c.asks).toHaveLength(2), { timeout: 4000 });
    await pause(50);
    expect(c.onEnd).not.toHaveBeenCalled();
    c.you(" Bon, raccroche.");
    await vi.waitFor(() => expect(c.sent.filter((e) => e.content === "Je raccroche ?")).toHaveLength(2), { timeout: 4000 });
    expect(c.onEnd).not.toHaveBeenCalled();
    c.call.hangUp();
  }, 12_000);

  it("« il a raccroché hier » ne pose aucune question, une phrase ordinaire n'est pas envoyée", async () => {
    const c = await open(false);
    c.you("Il a raccroché hier.");
    await vi.waitFor(() => expect(c.asks).toHaveLength(1), { timeout: 4000 });
    c.you(" Il fait beau.");
    await pause(1800);
    expect(c.asks).toHaveLength(1);
    expect(c.sent).toEqual([]);
    expect(c.onEnd).not.toHaveBeenCalled();
    c.call.hangUp();
  }, 12_000);

  it("laisse la main à une délégation arrivée entre-temps", async () => {
    const c = await open();
    c.you("Raccroche.");
    c.delegate();
    await pause(2500);
    expect(c.asks).toHaveLength(1);
    expect(c.asks[0]).toMatchObject({ text: "Raccroche.", answer: "" });
    c.call.hangUp();
  }, 12_000);
});

describe("après l'au revoir", () => {
  const open = async () => {
    const sent: { type: string; content?: string }[] = [];
    let dc: { onmessage?: (e: { data: string }) => void } = {};
    vi.stubGlobal("Audio", class {});
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ enabled: true, stop: () => {} }] }) } });
    vi.stubGlobal(
      "RTCPeerConnection",
      class {
        addTrack() {}
        createDataChannel = () => (dc = { readyState: "open", send: (s: string) => void sent.push(JSON.parse(s)) } as typeof dc);
        createOffer = async () => ({ sdp: "o" });
        setLocalDescription = async () => {};
        setRemoteDescription = async () => {};
        close() {}
      },
    );
    const asks: { text: string; ending?: boolean }[] = [];
    server.use(
      http.post("*/api/voice/session", () => HttpResponse.json({ sdp: "a", call: "c" })),
      http.get("*/api/voice/replies", () => HttpResponse.json({ cursor: 0, replies: [] })),
      http.post("*/api/voice/ask", async ({ request }) => {
        const b = (await request.json()) as { text: string; ending?: boolean };
        asks.push(b);
        return HttpResponse.json(/toute/.test(b.text) ? { hangup: true, say: "situation" } : {});
      }),
      http.post("*/api/voice/hangup", () => HttpResponse.json({})),
    );
    const onEnd = vi.fn();
    const call = await startLiveCall({ repo: "/g/app" }, { onLine: () => {}, onLive: () => {}, onStandby: () => {}, onThinking: () => {}, onEnd });
    const you = (delta: string) => dc.onmessage!({ data: JSON.stringify({ type: "session.input_transcript.delta", delta }) });
    you("Salut, à toute");
    await vi.waitFor(() => expect(sent.map((e) => e.content)).toEqual(["situation"]), { timeout: 4000 });
    return { asks, onEnd, you, call };
  };
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("se ferme trois secondes après, sans question", async () => {
    const c = await open();
    await pause(2500);
    expect(c.onEnd).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(c.onEnd).toHaveBeenCalledOnce(), { timeout: 1500 });
  }, 12_000);

  it("reste ouvert si l'opérateur reparle, et traite ce qu'il dit", async () => {
    const c = await open();
    c.you(" Ah, où en est le lot ?");
    await pause(3500);
    expect(c.onEnd).not.toHaveBeenCalled();
    c.you(" Bon, à toute.");
    await vi.waitFor(() => expect(c.asks.at(-1)).toMatchObject({ text: "Bon, à toute.", ending: true }), { timeout: 4000 });
    c.call.hangUp();
  }, 12_000);
});

describe("écran allumé pendant l'appel", () => {
  const stubCall = () => {
    const pc: { onconnectionstatechange?: () => void; connectionState?: string } = {};
    vi.stubGlobal("Audio", class {});
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ enabled: true, stop: () => {} }] }) } });
    vi.stubGlobal(
      "RTCPeerConnection",
      class {
        constructor() {
          return Object.assign(pc, {
            addTrack() {},
            createDataChannel: () => ({ readyState: "open", send: () => {} }),
            createOffer: async () => ({ sdp: "o" }),
            setLocalDescription: async () => {},
            setRemoteDescription: async () => {},
            close() {},
          });
        }
      },
    );
    server.use(
      http.post("*/api/voice/session", () => HttpResponse.json({ sdp: "a", call: "c" })),
      http.get("*/api/voice/replies", () => HttpResponse.json({ cursor: 0, replies: [] })),
      http.post("*/api/voice/hangup", () => HttpResponse.json({})),
    );
    return pc;
  };
  const start = () => startLiveCall({ repo: "/g/app" }, { onLine: () => {}, onLive: () => {}, onStandby: () => {}, onThinking: () => {}, onEnd: () => {} });
  const stubWakeLock = (request: () => Promise<unknown>) => Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
  const visibility = (state: string) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
    document.dispatchEvent(new Event("visibilitychange"));
  };
  afterEach(() => {
    Reflect.deleteProperty(navigator, "wakeLock");
    Reflect.deleteProperty(document, "visibilityState");
  });

  it("verrou pris à la connexion, repris au retour sur la page, relâché au raccrochage", async () => {
    stubCall();
    const release = vi.fn(async () => {});
    const request = vi.fn(async () => ({ release }));
    stubWakeLock(request);
    const call = await start();
    expect(request).toHaveBeenCalledExactlyOnceWith("screen");
    visibility("hidden");
    expect(request).toHaveBeenCalledTimes(1);
    visibility("visible");
    expect(request).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    release.mockClear();
    call.hangUp();
    expect(release).toHaveBeenCalledOnce();
    visibility("visible");
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("relâché quand la connexion tombe, même accordé après le raccrochage", async () => {
    const pc = stubCall();
    const release = vi.fn(async () => {});
    let grant!: (s: unknown) => void;
    stubWakeLock(() => new Promise((r) => (grant = r)));
    await start();
    pc.connectionState = "failed";
    pc.onconnectionstatechange!();
    grant({ release });
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
  });

  it.each([["sans l'API", undefined], ["verrou refusé", () => Promise.reject(new Error("NotAllowedError"))]])("%s : l'appel marche comme avant", async (_, request) => {
    stubCall();
    if (request) stubWakeLock(request);
    const call = await start();
    visibility("visible");
    call.hangUp();
  });
});

describe("la langue de l'appel", () => {
  it.each([
    ["en", "\nOperator: yes"],
    ["fr", "\nOpérateur : yes"],
  ] as const)("%s : part avec l'ouverture et chaque demande, et la voix reçoit la situation du bridge", async (lang, talk) => {
    setPreference(lang);
    const bodies: { lang?: string; talk?: string }[] = [];
    const sent: { content?: string }[] = [];
    let dc: { onmessage?: (e: { data: string }) => void } = {};
    vi.stubGlobal("Audio", class {});
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ enabled: true, stop: () => {} }] }) } });
    vi.stubGlobal(
      "RTCPeerConnection",
      class {
        addTrack() {}
        createDataChannel = () => (dc = { readyState: "open", send: (s: string) => void sent.push(JSON.parse(s)) } as typeof dc);
        createOffer = async () => ({ sdp: "o" });
        setLocalDescription = async () => {};
        setRemoteDescription = async () => {};
        close() {}
      },
    );
    server.use(
      http.post("*/api/voice/session", async ({ request }) => (bodies.push((await request.json()) as object), HttpResponse.json({ sdp: "a", call: "c" }))),
      http.get("*/api/voice/replies", () => HttpResponse.json({ cursor: 0, replies: [] })),
      http.post("*/api/voice/ask", async ({ request }) => (bodies.push((await request.json()) as object), HttpResponse.json({ ok: true, hangup: true, say: "situation" }))),
      http.post("*/api/voice/hangup", () => HttpResponse.json({})),
    );
    const call = await startLiveCall({ repo: "/g/app" }, { onLine: () => {}, onLive: () => {}, onStandby: () => {}, onThinking: () => {}, onEnd: () => {} });
    dc.onmessage!({ data: JSON.stringify({ type: "session.input_transcript.delta", delta: "yes" }) });
    dc.onmessage!({ data: JSON.stringify({ type: "session.delegation.created", delegation: { id: "d" } }) });
    await vi.waitFor(() => expect(sent.map((e) => e.content)).toEqual(["situation"]), { timeout: 4000 });
    expect(bodies.map((b) => b.lang)).toEqual([lang, lang]);
    expect(bodies[1]!.talk).toBe(talk);
    call.hangUp();
  });
});

describe("un au revoir anglais que la voix ne délègue pas", () => {
  it("est soumis au bridge", async () => {
    setPreference("en");
    const asks: { text: string; ending?: boolean }[] = [];
    let dc: { onmessage?: (e: { data: string }) => void } = {};
    vi.stubGlobal("Audio", class {});
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ enabled: true, stop: () => {} }] }) } });
    vi.stubGlobal(
      "RTCPeerConnection",
      class {
        addTrack() {}
        createDataChannel = () => (dc = { readyState: "open", send: () => {} } as typeof dc);
        createOffer = async () => ({ sdp: "o" });
        setLocalDescription = async () => {};
        setRemoteDescription = async () => {};
        close() {}
      },
    );
    server.use(
      http.post("*/api/voice/session", () => HttpResponse.json({ sdp: "a", call: "c" })),
      http.get("*/api/voice/replies", () => HttpResponse.json({ cursor: 0, replies: [] })),
      http.post("*/api/voice/ask", async ({ request }) => (asks.push((await request.json()) as { text: string }), HttpResponse.json({}))),
      http.post("*/api/voice/hangup", () => HttpResponse.json({})),
    );
    const call = await startLiveCall({ repo: "/g/app" }, { onLine: () => {}, onLive: () => {}, onStandby: () => {}, onThinking: () => {}, onEnd: () => {} });
    dc.onmessage!({ data: JSON.stringify({ type: "session.input_transcript.delta", delta: "Okay, talk to you later." }) });
    await vi.waitFor(() => expect(asks).toMatchObject([{ ending: true }]), { timeout: 4000 });
    call.hangUp();
  });
});

describe("la réponse remise à la voix par le bridge (ADR 0083)", () => {
  it("n'est pas redite par le téléphone, qui cesse d'attendre même sans tick ; sans le bridge, il la dit", async () => {
    const sent: { type: string; content: string }[] = [];
    const thought: boolean[] = [];
    let session: unknown;
    let dc: { onmessage?: (e: { data: string }) => void } = {};
    let tick = async () => {};
    vi.mocked(addTickPull).mockImplementation((fn) => ((tick = async () => void (await fn())), () => {}));
    vi.stubGlobal("Audio", class {});
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ enabled: true, stop: () => {} }] }) } });
    vi.stubGlobal(
      "RTCPeerConnection",
      class {
        addTrack() {}
        createDataChannel = () => (dc = { readyState: "open", send: (s: string) => void sent.push(JSON.parse(s)) } as typeof dc);
        createOffer = async () => ({ sdp: "o" });
        setLocalDescription = async () => {};
        setRemoteDescription = async () => {};
        close() {}
      },
    );
    const replies: { seq: number; say: string; thinking: string; said?: boolean }[] = [];
    server.use(
      http.post("*/api/voice/session", async ({ request }) => ((session = await request.json()), HttpResponse.json({ sdp: "a", call: "c" }))),
      http.get("*/api/voice/replies", ({ request }) => {
        const after = Number(new URL(request.url).searchParams.get("after") ?? 0);
        return HttpResponse.json({ cursor: replies.at(-1)?.seq ?? 0, replies: replies.filter((r) => r.seq > after) });
      }),
      http.post("*/api/voice/ask", () => HttpResponse.json({ ok: true, waiting: true })),
      http.post("*/api/voice/hangup", () => HttpResponse.json({})),
    );
    const call = await startLiveCall({ repo: "/g/app" }, { onLine: () => {}, onLive: () => {}, onStandby: () => {}, onThinking: (t) => void thought.push(t), onEnd: () => {} });
    expect(session).toMatchObject({ bridgeSays: true });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    dc.onmessage!({ data: JSON.stringify({ type: "session.input_transcript.delta", delta: "où en est le lot ?" }) });
    dc.onmessage!({ data: JSON.stringify({ type: "session.delegation.created", delegation: { id: "d" } }) });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(thought).toEqual([true]);
    replies.push({ seq: 1, say: "C'est fini.", thinking: "lot 3", said: true });
    await vi.advanceTimersByTimeAsync(8_000); // no tick: the page is hidden, only the reminder looks
    await vi.waitFor(() => expect(thought).toEqual([true, false]));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent).toEqual([]);
    replies.push({ seq: 2, say: "Autre chose.", thinking: "" });
    await Promise.all([tick(), tick()]); // two looks at once: said once
    expect(sent.map((e) => e.content)).toEqual(["Autre chose."]);
    call.hangUp();
    vi.useRealTimers();
  });
});
