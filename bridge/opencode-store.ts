// OpenCode's session store, read-only, whichever version wrote it — and the one rule that
// links a pane to a session in it. Shared by the reading view (opencode-transcript.ts) and the
// gauge (opencode-usage.ts) so the two can never name different conversations for one pane.
//
// TWO SCHEMAS (both verified on real databases, 2026-11-02):
//   - 2.x (opencode v2.0.12, `opencode.db`): `session_v2` + `session_message` (one row per turn,
//     `type` user|assistant, ordered by `seq`, `data.content` holds the blocks). Since 2.6.7 an
//     assistant row has `content: []` and its blocks are rows of `session_part` (`message_id`,
//     `ordinal`, `data` = the same block shape). One database MIXES both (older turns are not
//     migrated), and a 2.0.12 one has no `session_part` table.
//   - 1.x (opencode 1.15.10, `opencode-stable.db` — the file is named after the release channel):
//     drizzle's `session` + `message` (`data.role`, `data.tokens`) + `part` (one row per block:
//     text | reasoning | tool | step-start | step-finish | patch …, ordered by id).
// 1.x rows are rebuilt into the 2.x message shape here, so everything downstream reads one shape.
//
// WHICH FILE. The data dir can hold several `opencode*.db` (one per channel, or a 2.x next to a
// 1.x left behind); the one written last is the one in use.
//
// PANE → SESSION. A session herdr NAMES (`agent_session`, reported by the opencode integration)
// wins. Then the title OpenCode sets on its terminal, which follows the conversation on screen
// (verified on 2.6.7: `OC | <title>`, cut at 37 + "…" past 40; plain `OpenCode` at home and for a
// conversation not titled yet), then the `--session` it was launched with (which does not follow).
// Otherwise by directory, over ROOT sessions only (subagent runs are child sessions and
// never own a pane), and never a session created before the agent in the pane started: a freshly
// launched opencode has no session until its first message, and the directory then only holds
// OLDER conversations — serving one of them is the "wrong session" bug. Ambiguity (several live
// candidates, another opencode pane in the same directory, or an unknown start) is settled only
// by the pane's own mirror; no outright winner is no answer. A RESUMED conversation is older than
// its process: only the title, the arguments or the mirror can name it.

import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";

import { flatten, mirrorFragments, pickByContent } from "./transcript.ts";

/** A session updated more recently than this counts as live for the ambiguity rule. */
export const OPENCODE_LIVE_MS = 10 * 60 * 1000;

/** A session created this long before the pane's agent process still counts as its own (clock grain). */
const START_SLACK_MS = 2000;

/** Most sessions ever scored against one mirror. */
const MAX_CONTENT_CANDIDATES = 12;

/** Newest messages read per candidate when scoring — the mirror only ever shows recent turns. */
const CONTENT_TAIL_MESSAGES = 40;

/** One turn, in the 2.x `session_message` shape whatever the schema. */
export interface MessageRow {
  id: string;
  type: string;
  time_created: number;
  data: string;
}

export interface OpenCodeStore {
  db: InstanceType<typeof Database>;
  version: 1 | 2;
  /** 2.6.7+: a 2.x store whose assistant blocks may sit in `session_part`. */
  parted?: boolean;
}

/**
 * The database file in use: `path` itself when it is a file, else the most recently written
 * `opencode*.db` inside it (WAL included — opencode writes there first). Null when none.
 */
export function findOpenCodeDb(path: string): string | null {
  try {
    if (!path || !existsSync(path)) return null;
    if (!statSync(path).isDirectory()) return path;
    let best: { file: string; at: number } | null = null;
    for (const name of readdirSync(path)) {
      if (!/^opencode(-[\w.-]+)?\.db$/.test(name)) continue;
      const file = join(path, name);
      const at = Math.max(
        statSync(file).mtimeMs,
        existsSync(`${file}-wal`) ? statSync(`${file}-wal`).mtimeMs : 0,
      );
      if (!best || at > best.at) best = { file, at };
    }
    return best?.file ?? null;
  } catch {
    return null;
  }
}

/** Open the store read-only and tell its schema apart, or null (no file, unknown schema). */
export function openOpenCodeStore(path: string): OpenCodeStore | null {
  const file = findOpenCodeDb(path);
  if (!file) return null;
  let db: InstanceType<typeof Database> | null = null;
  try {
    db = new Database(file, { readonly: true });
    const has = (t: string) =>
      db!.query(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(t) !== null;
    if (has("session_v2")) return { db, version: 2, parted: has("session_part") };
    if (has("session") && has("message") && has("part")) return { db, version: 1 };
    db.close();
    return null;
  } catch {
    db?.close();
    return null;
  }
}

const sessionTable = (s: OpenCodeStore) => (s.version === 2 ? "session_v2" : "session");

export interface SessionRow {
  id: string;
  time_created: number;
  time_updated: number;
  model: string | null;
  title: string | null;
}

export function getSession(s: OpenCodeStore, id: string): SessionRow | null {
  return s.db
    .query<SessionRow, [string]>(
      `SELECT id, time_created, time_updated, model, title FROM ${sessionTable(s)} WHERE id = ? LIMIT 1`,
    )
    .get(id);
}

/** Root sessions filed under `cwd` (with or without a trailing slash), newest activity first. */
function rootSessions(s: OpenCodeStore, cwd: string): SessionRow[] {
  return s.db
    .query<SessionRow, [string, string]>(
      `SELECT id, time_created, time_updated, model, title FROM ${sessionTable(s)}
       WHERE (directory = ? OR directory = ?) AND (parent_id IS NULL OR parent_id = '')
       ORDER BY time_updated DESC`,
    )
    .all(cwd, cwd.endsWith("/") ? cwd.slice(0, -1) : `${cwd}/`);
}

/**
 * A session's turns oldest-first, in the 2.x shape. `tail` keeps only the newest N; `assistant`
 * keeps only assistant turns (the gauge's read).
 */
export function messageRows(
  s: OpenCodeStore,
  sessionId: string,
  opts: { tail?: number; assistant?: boolean } = {},
): MessageRow[] {
  const limit = opts.tail ?? -1; // sqlite: a negative LIMIT is no limit
  if (s.version === 2) {
    const rows = s.db
      .query<MessageRow, [string, number]>(
        `SELECT id, type, time_created, data FROM session_message
         WHERE session_id = ? ${opts.assistant ? "AND type = 'assistant'" : ""}
         ORDER BY seq DESC LIMIT ?`,
      )
      .all(sessionId, limit)
      .reverse();
    if (!s.parted) return rows;
    const parts = partsByMessage(s, "session_part", "ordinal", sessionId, tailIds(rows, opts.tail));
    return rows.map((r) => withParts(r, parts.get(r.id)));
  }
  const messages = s.db
    .query<{ id: string; time_created: number; data: string }, [string, number]>(
      `SELECT id, time_created, data FROM message WHERE session_id = ?
       ${opts.assistant ? "AND json_extract(data, '$.role') = 'assistant'" : ""}
       ORDER BY time_created DESC, id DESC LIMIT ?`,
    )
    .all(sessionId, limit)
    .reverse();
  if (messages.length === 0) return [];
  const parts = partsByMessage(s, "part", "id", sessionId, tailIds(messages, opts.tail));
  return messages.map((m) => v1Row(m, parts.get(m.id) ?? []));
}

/** The ids to narrow a parts read to — a whole-session read takes every part instead. */
const tailIds = (rows: { id: string }[], tail?: number) =>
  tail === undefined ? null : rows.map((r) => r.id);

/** A session's parsed parts, grouped by message, each list in `order`. */
function partsByMessage(
  s: OpenCodeStore,
  table: "part" | "session_part",
  order: "id" | "ordinal",
  sessionId: string,
  ids: string[] | null,
): Map<string, unknown[]> {
  const parts = new Map<string, unknown[]>();
  const rows = s.db
    .query<{ message_id: string; data: string }, string[]>(
      `SELECT message_id, data FROM ${table} WHERE session_id = ?
       ${ids ? `AND message_id IN (${ids.map(() => "?").join(",")})` : ""}
       ORDER BY message_id, ${order}`,
    )
    .all(sessionId, ...(ids ?? []));
  for (const p of rows) {
    try {
      const list = parts.get(p.message_id) ?? [];
      list.push(JSON.parse(p.data));
      parts.set(p.message_id, list);
    } catch {
      // corrupt part — the rest of the turn still reads
    }
  }
  return parts;
}

/** A 2.x row with its `session_part` blocks put back in `data.content`; untouched when it has none. */
function withParts(row: MessageRow, content: unknown[] | undefined): MessageRow {
  if (!content) return row;
  try {
    return { ...row, data: JSON.stringify({ ...(JSON.parse(row.data) as object), content }) };
  } catch {
    return { ...row, data: JSON.stringify({ content }) };
  }
}

/** One 1.x message + its parts, as a 2.x `session_message` row. Pure — exported for the tests. */
export function v1Row(
  m: { id: string; time_created: number; data: string },
  parts: unknown[],
): MessageRow {
  let info: Record<string, unknown> = {};
  try {
    info = JSON.parse(m.data) as Record<string, unknown>;
  } catch {
    // an unreadable header still carries its parts
  }
  const blocks = parts.filter(
    (p): p is Record<string, unknown> => p !== null && typeof p === "object",
  );
  if (info.role === "user") {
    const text = blocks
      .filter((b) => b.type === "text" && typeof b.text === "string" && !b.synthetic)
      .map((b) => b.text as string)
      .join("\n");
    return { id: m.id, type: "user", time_created: m.time_created, data: JSON.stringify({ text }) };
  }
  const content = blocks.flatMap((b): unknown[] => {
    if ((b.type === "text" || b.type === "reasoning") && typeof b.text === "string")
      return [{ type: b.type, text: b.text }];
    if (b.type !== "tool") return [];
    const state = (b.state ?? {}) as Record<string, unknown>;
    const out = typeof state.output === "string" ? state.output : state.error;
    return [
      {
        type: "tool",
        name: b.tool,
        state: {
          status: state.status,
          input: state.input,
          content: typeof out === "string" ? [{ type: "text", text: out }] : [],
        },
      },
    ];
  });
  return {
    id: m.id,
    type: info.role === "assistant" ? "assistant" : String(info.role ?? ""),
    time_created: m.time_created,
    data: JSON.stringify({ content, tokens: info.tokens }),
  };
}

export interface ResolveOpts {
  /** The session herdr reports for the pane (opencode integration) — wins when the store has it. */
  sessionId?: string | null;
  cwd: string;
  now?: () => number;
  /** Start of the pane's agent process (ms epoch); null when unknown — then only the mirror decides. */
  startedAt?: number | null;
  /** Another opencode pane sits in the same directory: the clock cannot tell them apart. */
  shared?: boolean;
  /** The terminal title the pane's OpenCode set, if the engine reports it. */
  title?: string | null;
  /** The agent process's arguments. */
  argv?: readonly string[];
  /** The pane's terminal mirror, read only when the clock cannot decide. */
  mirror?: string | null | (() => Promise<string | null>);
}

/** The sessions this pane's agent could have opened: its directory, not older than its process. */
export function paneCandidates(s: OpenCodeStore, cwd: string, startedAt: number | null) {
  return rootSessions(s, cwd).filter((c) => startedAt === null || c.time_created >= startedAt - START_SLACK_MS);
}

/** What the title claims is on screen: a conversation's title, "" for home or an untitled one, null for no claim. */
function shownTitle(title: string | null | undefined): string | null {
  if (title === "OpenCode") return "";
  return /^OC \| (.+)$/.exec(title ?? "")?.[1] ?? null;
}

const titleNames = (shown: string, title: string | null) =>
  title !== null && (shown.endsWith("…") ? title.startsWith(shown.slice(0, -1)) : title === shown);

const untitled = (c: SessionRow) => !c.title || /^(New|Child) session - \d{4}-/.test(c.title);

/** How the arguments opened OpenCode: the session they name, and whether they resume one at all. */
function launch(argv: readonly string[] = []) {
  let id: string | null = null;
  let resumes = false;
  argv.forEach((a, i) => {
    const flag = /^(?:--session|-s)(?:=(.*))?$/.exec(a);
    if (flag) id = flag[1] ?? argv[i + 1] ?? null;
    if (flag || a === "--continue" || a === "-c") resumes = true;
  });
  return { id: id as string | null, resumes };
}

async function fromMirror(s: OpenCodeStore, opts: ResolveOpts, among: SessionRow[]) {
  if (among.length === 0) return null;
  const mirror = typeof opts.mirror === "function" ? await opts.mirror() : opts.mirror;
  return mirror ? pickByMirror(s, among.slice(0, MAX_CONTENT_CANDIDATES), mirror) : null;
}

/** True when the pane is provably on a conversation with nothing in it yet. Ask once resolution failed. */
export function isUnstarted(s: OpenCodeStore, opts: ResolveOpts): boolean {
  const shown = shownTitle(opts.title);
  if (!opts.cwd || shown) return false;
  const startedAt = opts.startedAt ?? null;
  const candidates = paneCandidates(s, opts.cwd, startedAt);
  if (shown === "") return !candidates.some(untitled);
  return startedAt !== null && candidates.length === 0 && !launch(opts.argv).resumes;
}

/** The session backing a pane, or null when there is no safe answer. See the header. */
export async function resolveOpenCodeSession(
  s: OpenCodeStore,
  opts: ResolveOpts,
): Promise<string | null> {
  if (opts.sessionId && getSession(s, opts.sessionId)) return opts.sessionId;
  if (!opts.cwd) return null;
  const shown = shownTitle(opts.title);
  const { id, resumes } = launch(opts.argv);
  const opening = id ? getSession(s, id) : null;
  if (shown) {
    // `--session` may name a conversation of another directory, so it joins the directory's own.
    const pool = rootSessions(s, opts.cwd);
    if (opening && !pool.some((c) => c.id === opening.id)) pool.push(opening);
    const named = pool.filter((c) => titleNames(shown, c.title));
    return named.length === 1 ? named[0]!.id : fromMirror(s, opts, named);
  }
  if (opening && (shown === null || untitled(opening))) return opening.id;
  const startedAt = opts.startedAt ?? null;
  const since = paneCandidates(s, opts.cwd, startedAt);
  const candidates = shown === "" ? since.filter(untitled) : since;
  // No title to go by, and the conversation on screen may predate the process: only the screen knows.
  if (shown === null && (resumes || candidates.length === 0)) return fromMirror(s, opts, rootSessions(s, opts.cwd));
  if (candidates.length === 0) return null;
  const at = (opts.now ?? Date.now)();
  const live = candidates.filter((c) => at - c.time_updated < OPENCODE_LIVE_MS).length;
  if (startedAt !== null && !opts.shared && live < 2) return candidates[0]!.id;
  return fromMirror(s, opts, candidates);
}

/**
 * All matchable prose of one message's data JSON: the user text, every assistant text (and
 * non-empty reasoning) block, and every tool call — BOTH its input and its result. The mirror
 * shows both sides of a call, and the input is often the most distinctive line on screen.
 */
function messageProse(data: string): string {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(data) as Record<string, unknown>;
  } catch {
    return "";
  }
  const out: string[] = [];
  if (typeof parsed.text === "string") out.push(parsed.text);
  const content = Array.isArray(parsed.content) ? parsed.content : [];
  for (const raw of content) {
    if (raw === null || typeof raw !== "object") continue;
    const block = raw as Record<string, unknown>;
    if ((block.type === "text" || block.type === "reasoning") && typeof block.text === "string") {
      out.push(block.text);
    } else if (block.type === "tool") {
      const state =
        block.state !== null && typeof block.state === "object"
          ? (block.state as Record<string, unknown>)
          : {};
      if (state.input !== null && typeof state.input === "object") {
        for (const value of Object.values(state.input as Record<string, unknown>)) {
          if (typeof value === "string" && value.trim() !== "") out.push(value);
        }
      }
      const result = toolResultText(state.content);
      if (result !== "") out.push(result);
    }
  }
  return out.join("\n");
}

/** Flatten a tool block's `state.content` — in practice always `[{type:'text'}]`. */
export function toolResultText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((b) =>
      b !== null && typeof b === "object" && typeof (b as { text?: unknown }).text === "string"
        ? (b as { text: string }).text
        : "",
    )
    .filter(Boolean)
    .join("\n");
}

/** OpenCode's TUI echoes a command as `$ <cmd>`; the store holds the bare `<cmd>`. */
function deEcho(fragment: string): string {
  return fragment.replace(/^\$\s+/, "");
}

/** Which candidate the mirror is showing — null unless one wins outright. */
function pickByMirror(s: OpenCodeStore, candidates: { id: string }[], mirror: string): string | null {
  const fragments = mirrorFragments(mirror);
  if (fragments.length === 0) return null;
  const scores: { path: string; hits: number }[] = [];
  for (const { id } of candidates) {
    try {
      const prose = flatten(
        messageRows(s, id, { tail: CONTENT_TAIL_MESSAGES }).map((r) => messageProse(r.data)).join("\n"),
      ).replace(/\n/g, " ");
      scores.push({
        path: id,
        hits: fragments.filter((f) => prose.includes(f) || prose.includes(deEcho(f))).length,
      });
    } catch {
      continue; // unreadable session — it simply scores nothing
    }
  }
  return pickByContent(scores);
}

/**
 * Everything the pane → session link needs to know about one pane, gathered from herdr: its
 * reported session and title, its foreground process's arguments and start, whether another opencode pane shares its
 * directory, and (lazily) its mirror. Shared by the history route and the gauge.
 */
export async function paneResolveOpts(
  pane: { paneId: string; agent: string; cwd: string; agentSessionId?: string | null; terminalTitle?: string },
  agents: readonly { paneId: string; agent: string; cwd: string }[],
  herdr: {
    paneProcess(paneId: string): Promise<{ pid: number; argv?: string[] } | null>;
    readPane(paneId: string, source: "recent", lines: number, format: "ansi"): Promise<{ text: string }>;
  },
  processStartedAt: (pid: number) => Promise<number | null>,
): Promise<ResolveOpts> {
  const proc = await herdr.paneProcess(pane.paneId).catch(() => null);
  return {
    sessionId: pane.agentSessionId ?? null,
    title: pane.terminalTitle ?? null,
    argv: proc?.argv ?? [],
    cwd: pane.cwd,
    startedAt: proc ? await processStartedAt(proc.pid).catch(() => null) : null,
    shared: agents.some((a) => a.paneId !== pane.paneId && a.agent === pane.agent && a.cwd === pane.cwd),
    // "ansi", not "text": the plain-text conversion takes seconds on an idle pane (docs/reference/HERDR_API.md).
    mirror: () => herdr.readPane(pane.paneId, "recent", 200, "ansi").then((r) => r.text, () => null),
  };
}
