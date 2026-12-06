import { http, HttpResponse } from "msw";
import { toast } from "sonner";

import { t } from "@/i18n";
import fixtures from "./fixtures.json";

// The playable demo's bridge: every /api request answered in the browser. Reads come from what the
// real UI read off a seeded demo bridge (docs/media/demo-src/record.mjs); the board's own writes —
// a card created, moved, edited, a comment — live in memory until the page reloads. Anything else
// (a terminal, a call, an update) says it takes the installed app.

export const INSTALL_URL = "https://github.com/Xhelliom/herdwise#quick-install";
const ME = "maya@example.com";

type Json = Record<string, unknown>;
type Card = Json & { id: string; status: string; position: number };

// The fixtures were recorded once: move every timestamp in them as if they had been recorded just now.
const YEAR = 365 * 86_400_000;
function shifted<T>(value: T, by: number, from: number): T {
  if (typeof value === "number") return (Math.abs(value - from) < YEAR ? value + by : value) as T;
  if (typeof value === "string" && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value)) {
    const ms = Date.parse(value);
    return (Math.abs(ms - from) < YEAR ? new Date(ms + by).toISOString() : value) as T;
  }
  if (Array.isArray(value)) return value.map((v) => shifted(v, by, from)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shifted(v, by, from)])) as T;
  return value;
}

const blank = (sample: Json): Json =>
  Object.fromEntries(
    Object.entries(sample).map(([k, v]) => [k, Array.isArray(v) ? [] : typeof v === "boolean" ? false : typeof v === "number" ? 0 : v && typeof v === "object" ? {} : null]),
  );

const unavailable = (status: number) => {
  toast(t("demo.unavailable"), { id: "demo-unavailable", action: { label: t("demo.install"), onClick: () => window.open(INSTALL_URL, "_blank", "noopener") } });
  return HttpResponse.json({ error: t("demo.unavailable") }, { status });
};

/** A fresh in-memory bridge: one per page load (or per test). */
export function demoHandlers() {
  const responses = shifted(structuredClone(fixtures.responses) as Record<string, Json>, Date.now() - fixtures.recordedAt, fixtures.recordedAt);
  const list = responses["/api/cards"] as Json & { cards: Card[] };
  const cards = list.cards;
  const template = blank(cards[0]);
  const threads = new Map<string, Json[]>();
  const thread = (key: string) => {
    if (!threads.has(key)) threads.set(key, structuredClone(((responses[key]?.comments as Json[] | undefined) ?? [])));
    return threads.get(key)!;
  };
  const find = (id: string) => cards.find((c) => c.id === id);
  const now = () => Date.now();

  const read = (url: URL): Json | undefined => {
    const path = decodeURIComponent(url.pathname);
    if (path === "/api/cards") return { ...list, cards };
    if (path === "/api/project/comments") return { ...responses[path + url.search], comments: thread(path + url.search) };
    let m = /^\/api\/cards\/([^/]+)(\/comments|\/deliverables)?$/.exec(path);
    if (m) {
      const card = find(m[1]);
      if (!card) return undefined;
      if (m[2] === "/comments") return { comments: thread(path) };
      if (m[2] === "/deliverables") return { deliverables: [] };
      const detail = responses[path] ?? { predecessor: null, parent: null, duplicate: null, originCard: null, children: [], sessions: [], reviews: [], events: [], milestoneEvents: [], reportEvents: [], lot: null, awaiting: null, identities: {} };
      return { ...detail, card: { ...(detail.card as Json | undefined), ...card } };
    }
    const exact = responses[path + url.search] ?? responses[path] ?? Object.entries(responses).find(([k]) => k.startsWith(path + "?"))?.[1];
    if (exact) return exact;
    // A live terminal is the one thing a browser cannot fake: say where to get it.
    m = /^\/api\/pane\/([^/]+)(\/history)?$/.exec(path);
    const notice = { uuid: "demo", ts: new Date().toISOString(), role: "assistant", parts: [{ kind: "text", text: `${t("demo.unavailable")} — [${t("demo.install")}](${INSTALL_URL})` }] };
    if (m?.[2]) return { paneId: m[1], available: true, entries: [notice], hasMore: false, total: 1, fileTruncated: false, queued: [] };
    if (m) return { paneId: m[1], text: `${t("demo.unavailable")} — ${INSTALL_URL}`, truncated: false, revision: 1 };
    return undefined;
  };

  return [
    http.all("/api/*", async ({ request }) => {
      const url = new URL(request.url);
      const path = decodeURIComponent(url.pathname);
      if (request.method === "GET") {
        const body = read(url);
        return body ? HttpResponse.json(body) : HttpResponse.json({ error: t("demo.unavailable") }, { status: 404 });
      }
      const body = ((await request.json().catch(() => ({}))) ?? {}) as Json;
      if (request.method === "POST" && path === "/api/cards") {
        const at = now();
        const card = { ...template, repoPath: cards[0].repoPath, baseRef: "main", status: "backlog", createdBy: ME, position: Math.max(0, ...cards.map((c) => c.position)) + 1, ...body, id: crypto.randomUUID(), createdAt: at, updatedAt: at, statusSince: at } as Card;
        cards.push(card);
        return HttpResponse.json({ ok: true, card });
      }
      const m = /^\/api\/cards\/([^/]+)$/.exec(path);
      const card = m && find(m[1]);
      if (card && request.method === "PATCH") {
        const at = now();
        if (body.status && body.status !== card.status) card.statusSince = at;
        Object.assign(card, body, { updatedAt: at });
        return HttpResponse.json({ ok: true, card });
      }
      if (card && request.method === "DELETE") {
        cards.splice(cards.indexOf(card), 1);
        return HttpResponse.json({ ok: true });
      }
      if (request.method === "POST" && (/^\/api\/cards\/[^/]+\/comments$/.test(path) || path === "/api/project/comments")) {
        const lines = thread(path + url.search);
        const text = String(body.text ?? "");
        const comment = { id: lines.length + 1, ts: now(), by: ME, as: "person", text, mentions: [...text.matchAll(/@(\w+)/g)].map((x) => x[1]) };
        lines.push(comment);
        return HttpResponse.json({ comment });
      }
      return unavailable(501);
    }),
  ];
}
