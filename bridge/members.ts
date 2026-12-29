// The people of a project whose repositories are on GitHub (ADR 0095): who is there, inviting by login,
// cancelling, removing, and the message to send. GitHub holds the access; the board stores none of it
// and asks when the screen does, never on a tick. Every write is the operator's.

import { boardApart } from "./board-apart.ts";
import { PANE_HEADER, type BoardContext } from "./board-routes.ts";
import { ghApi, normalizeRemote, remoteAddresses, runGh, type GhApiFailure, type GitRunner } from "./git.ts";
import { peopleOnDefaultBranch, type Person, type PersonName } from "./people.ts";
import { joinLine, parseInvitation } from "./project-join.ts";
import { reposOf } from "./prs.ts";

type Role = "code" | "board";
interface Refusal {
  ok: false;
  kind: GhApiFailure["kind"] | "other-host" | "no-remote" | "mixed" | "organization";
  error: string;
  /** The project's page on a server that is not GitHub. */
  page?: string;
}
const no = (kind: Refusal["kind"], error: string): Refusal => ({ ok: false, kind, error });

// ── the project's repositories ──

/** One of the project's repositories, read from its own remotes. */
interface Target {
  role: Role;
  /** `owner/name` on github.com, or why there is none to manage. */
  slug: string | Refusal;
  /** What the invitation names; null when it means nothing on another machine. */
  address: string | null;
}

function targetOf(role: Role, urls: string[]): Target {
  const keys = new Set(urls.map((u) => normalizeRemote(u) ?? u));
  const url = urls[0];
  if (!url) return { role, address: null, slug: no("no-remote", "this repository is on no server yet: nobody can be invited to it") };
  if (keys.size > 1) return { role, address: null, slug: no("mixed", "this remote names several repositories: manage the access on their own pages") };
  const key = [...keys][0]!;
  if (/^github\.com\/(?!\.+\/)[\w.-]+\/(?!\.+$)[\w.-]+$/.test(key)) {
    const lower = key.slice("github.com/".length);
    // As written: the clone's folder takes its name from it.
    const written = /([^/:]+\/[^/]+?)(?:\.git)?\/*$/i.exec(url.trim())?.[1];
    const slug = written?.toLowerCase() === lower ? written : lower;
    // Rebuilt, never copied: the remote's own address may hold a token.
    return { role, slug, address: /^https?:/i.test(url) ? `https://github.com/${slug}.git` : `git@github.com:${slug}.git` };
  }
  const shareable = /^[^/]*\./.test(key) && !("error" in parseInvitation(url));
  // From the normalized key: no user or token of the remote's address goes with it.
  const page = /^[^/]*\./.test(key) ? { page: `https://${key}` } : {};
  return { role, address: shareable ? url : null, slug: { ...no("other-host", "this repository is not on GitHub: invite and remove people on its server's own page"), ...page } };
}

/** The code's repository, then the board's when it has its own (judged as in ADR 0094). */
async function targetsOf(ctx: BoardContext, repo: string): Promise<Target[]> {
  const all = await remoteAddresses(repo);
  const share = ctx.db.repoShare(repo);
  const code = targetOf("code", all.get("origin") ?? [...all.values()].flat());
  return share && (await boardApart(ctx.db, repo)) ? [code, targetOf("board", all.get(share) ?? [])] : [code];
}

// ── what GitHub says of one ──

interface Account {
  login: string;
  id: number;
}
interface Seen {
  ok: true;
  role: Role;
  name: string;
  owner: string;
  private: boolean;
  canManage: boolean;
  /** GitHub has a read-only right on an organization's repository only. */
  canReadOnly: boolean;
  members: (Account & { right: string })[];
  invitations: { id: number; account: Account | null; right: string; createdAt: string; expired: boolean }[];
}
type Look = Seen | (Refusal & { role: Role; name: string | null });

const NO_RIGHT = "this machine's GitHub account does not have the right to do this on the repository";
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

async function look(repo: string, t: Target, gh: GitRunner): Promise<Look> {
  if (typeof t.slug !== "string") return { ...t.slug, role: t.role, name: null };
  const fail = (f: Refusal): Look => ({ ...f, role: t.role, name: t.slug as string });
  const r = await ghApi(repo, `repos/${t.slug}`, {}, gh);
  if (!r.ok) return fail(r.kind === "not-found" ? no("no-right", "this machine's GitHub account cannot see this repository: no access, or it is gone") : r);
  const about = r.rows[0] as { full_name: string; private: boolean; owner: { login: string; type: string }; permissions?: { admin?: boolean; push?: boolean } };
  if (!about.permissions?.push) return fail(no("no-right", "only someone who can write to this repository sees its members"));
  const canManage = about.permissions.admin === true;
  // `full_name`: a renamed repository answers a read under its old name, not a write.
  const [members, invitations] = await Promise.all([
    ghApi(repo, `repos/${about.full_name}/collaborators?per_page=100`, { list: true }, gh),
    canManage ? ghApi(repo, `repos/${about.full_name}/invitations?per_page=100`, { list: true }, gh) : { ok: true as const, rows: [] },
  ]);
  if (!members.ok) return fail(members);
  if (!invitations.ok) return fail(invitations);
  return {
    ok: true,
    role: t.role,
    name: about.full_name,
    owner: about.owner.login,
    private: about.private,
    canManage,
    canReadOnly: about.owner.type === "Organization",
    members: (members.rows as (Account & { role_name: string })[]).map((m) => ({ login: m.login, id: m.id, right: m.role_name })),
    invitations: (invitations.rows as { id: number; invitee: Account | null; permissions: string; created_at: string; expired?: boolean }[]).map((i) => ({
      id: i.id,
      account: i.invitee && { login: i.invitee.login, id: i.invitee.id },
      right: i.permissions,
      createdAt: i.created_at,
      expired: i.expired === true,
    })),
  };
}

// ── who that is on the board ──

/**
 * The board's person behind a GitHub account, only on a proof: `github` in people.toml, or a commit
 * address of GitHub's that carries the account's number. A likeness of names is none. Pure.
 */
export function personOf(account: Account, roster: Person[], names: Record<string, PersonName>): { email: string; name: string; emails: string[] } | null {
  const entry = (email: string) => roster.find((p) => [p.email, ...p.aliases].some((e) => same(e, email)));
  const mainOf = (email: string) => entry(email)?.email ?? names[email]?.email ?? email;
  const known = [...Object.keys(names), ...roster.flatMap((p) => [p.email, ...p.aliases])];
  const numbered = known.filter((e) => Number(/^(\d+)\+[^@]*@users\.noreply\.github\.com$/i.exec(e)?.[1]) === account.id);
  const found = new Set([...roster.filter((p) => p.github && same(p.github, account.login)).map((p) => p.email), ...numbered.map(mainOf)]);
  const [email] = found;
  const listed = email === undefined ? undefined : entry(email);
  // Two people for one account, or a person said to be another account: no answer.
  if (email === undefined || found.size > 1 || (listed?.github && !same(listed.github, account.login))) return null;
  return { email, name: listed?.name ?? names[email]?.name ?? email, emails: [...new Set([email, ...known.filter((e) => same(mainOf(e), email))])] };
}

async function matcher(ctx: BoardContext, repo: string) {
  const roster = await peopleOnDefaultBranch(repo);
  const names = ctx.db.identities()[repo]?.names ?? {};
  return (a: Account) => personOf(a, roster, names);
}
const shown = (p: ReturnType<typeof personOf>) => p && { email: p.email, name: p.name };

// ── reading ──

async function list(ctx: BoardContext, repo: string, gh: GitRunner): Promise<Response> {
  const targets = await targetsOf(ctx, repo);
  const [looks, me] = await Promise.all([Promise.all(targets.map((t) => look(repo, t, gh))), targets.some((t) => typeof t.slug === "string") ? viewer(repo, gh) : null]);
  const match = await matcher(ctx, repo);
  const seen = looks.filter((l) => l.ok);
  const self = me?.ok ? me.login : null;
  const accounts = new Map(seen.flatMap((l) => l.members).map((m) => [m.login.toLowerCase(), m]));
  return ctx.json({
    ok: true,
    shared: ctx.db.repoShare(repo) !== null,
    separate: targets.length > 1,
    me: self,
    repos: looks.map((l) => (l.ok ? { ok: true, role: l.role, name: l.name, private: l.private, canManage: l.canManage, canReadOnly: l.canReadOnly } : l)),
    members: [...accounts.values()]
      .map((a) => ({
        login: a.login,
        person: shown(match(a)),
        self: self !== null && same(a.login, self),
        owner: seen.some((l) => same(l.owner, a.login)),
        // A repository that could not be read is absent: unknown, not « no access ».
        access: Object.fromEntries(seen.map((l) => [l.role, l.members.find((m) => m.id === a.id)?.right ?? null])),
      }))
      .sort((a, b) => a.login.localeCompare(b.login)),
    invitations: seen.flatMap((l) =>
      l.invitations.map((i) => ({ login: i.account?.login ?? null, person: i.account && shown(match(i.account)), on: l.role, right: i.right, createdAt: i.createdAt, expired: i.expired })),
    ),
  });
}

async function viewer(repo: string, gh: GitRunner): Promise<{ ok: true; login: string } | GhApiFailure> {
  const r = await ghApi(repo, "user", {}, gh);
  return r.ok ? { ok: true, login: (r.rows[0] as Account).login } : r;
}

// ── the message ──

const TEXT = {
  en: { hello: (n: string) => `I invite you to the project “${n}” in Herdwise.`, accept: "First, accept on GitHub:", then: "Then, in Herdwise: “Add a project”, “Join a project”, and paste this whole message." },
  fr: { hello: (n: string) => `Je t'invite sur le projet « ${n} » dans Herdwise.`, accept: "D'abord, accepte sur GitHub :", then: "Ensuite, dans Herdwise : « Ajouter un projet », « Rejoindre un projet », et colle ce message en entier." },
};

/** What to send, ending with the line « Join a project » reads. Null when an address means nothing elsewhere. */
function message(targets: Target[], accept: Role[], lang: unknown): string | null {
  const code = targets[0]!.address;
  const board = targets.length > 1 ? targets[1]!.address : code;
  if (!code || !board) return null;
  const say = TEXT[lang === "fr" ? "fr" : "en"];
  const links = targets.flatMap((t) => (typeof t.slug === "string" && accept.includes(t.role) ? [`https://github.com/${t.slug}/invitations`] : []));
  const name = code.replace(/\/+$/, "").replace(/\.git$/i, "").split(/[/:]/).pop()!;
  return [say.hello(name), "", ...(links.length ? [say.accept, ...links, ""] : []), say.then, "", joinLine(code, board)].join("\n");
}

// ── the gestures ──

type Done = { ok: true; state: "invited" | "added" | "already-member" | "already-invited" | "removed" | "cancelled" | "absent" };
type Outcome = (Done | Refusal) & { role: Role; name: string | null };
type Gesture = "invite" | "cancel" | "remove";

const memberOf = (s: Seen, login: string) => s.members.find((m) => same(m.login, login));
const pendingOf = (s: Seen, login: string) => s.invitations.find((i) => i.account && same(i.account.login, login));

/** One gesture on one repository. Asked again, it finds what is already done. */
async function act(what: Gesture, repo: string, s: Seen, login: string, readOnly: boolean, gh: GitRunner): Promise<Done | Refusal> {
  if (!s.canManage) return no("no-right", NO_RIGHT);
  const seat = `repos/${s.name}/collaborators/${login}`;
  const member = memberOf(s, login);
  const pending = pendingOf(s, login);
  if (what === "invite") {
    // GitHub would replace the right a member has.
    if (member) return { ok: true, state: "already-member" };
    if (pending && !pending.expired) return { ok: true, state: "already-invited" };
    const r = await ghApi(repo, seat, { method: "PUT", fields: s.canReadOnly ? [`permission=${readOnly ? "pull" : "push"}`] : [] }, gh);
    // No body: an organization's member, in at once.
    return r.ok ? { ok: true, state: r.rows.length ? "invited" : "added" } : r;
  }
  if (what === "remove" && member) {
    const r = await ghApi(repo, seat, { method: "DELETE" }, gh);
    if (!r.ok) return r;
    // GitHub answers yes even when a team, or the organization itself, still lets the person in.
    if (s.canReadOnly && (await ghApi(repo, seat, {}, gh)).ok)
      return no("organization", "this person still has access through the organization or one of its teams: remove them there");
    return { ok: true, state: "removed" };
  }
  if (!pending) return { ok: true, state: "absent" };
  const r = await ghApi(repo, `repos/${s.name}/invitations/${pending.id}`, { method: "DELETE" }, gh);
  return r.ok ? { ok: true, state: "cancelled" } : r;
}

/** Why nobody touches this account from here, or null. */
function shielded(looks: Look[], login: string, me: string): { kind: string; error: string } | null {
  if (same(login, me)) return { kind: "self", error: "this is your own GitHub account" };
  if (looks.some((l) => l.ok && same(l.owner, login))) return { kind: "owner", error: "this account owns the repository" };
  return null;
}

async function gesture(what: Gesture, ctx: BoardContext, repo: string, login: string, body: Record<string, unknown>, gh: GitRunner): Promise<Response> {
  const refuse = (kind: string, error: string, status = 409) => ctx.json({ ok: false, kind, error }, status);
  const all = await targetsOf(ctx, repo);
  const on = body.on ?? all.map((t) => t.role);
  if (!Array.isArray(on) || on.length === 0 || !on.every((r) => all.some((t) => t.role === r)))
    return ctx.text(`on must list repositories of this project: ${all.map((t) => t.role).join(", ")}`, 400);
  const targets = all.filter((t) => on.includes(t.role));

  if (targets.some((t) => typeof t.slug === "string")) {
    const me = await viewer(repo, gh);
    if (!me.ok) return refuse(me.kind, me.error);
    if (same(login, me.login)) return refuse("self", shielded([], login, me.login)!.error);
    if (what === "invite") {
      const r = await ghApi(repo, `users/${login}`, {}, gh);
      if (!r.ok && r.kind !== "not-found") return refuse(r.kind, r.error);
      if (!r.ok || (r.rows[0] as { type?: string }).type !== "User") return refuse("no-account", "no person has this login on GitHub", 404);
    }
  }
  const looks = await Promise.all(targets.map((t) => look(repo, t, gh)));
  const kept = shielded(looks, login, "");
  if (kept) return refuse(kept.kind, kept.error);
  if (body.readOnly === true && looks.some((l) => l.ok && !l.canReadOnly))
    return refuse("read-only", "GitHub has no read-only access on a personal repository: only on an organization's");

  const results: Outcome[] = await Promise.all(looks.map(async (l) => (l.ok ? { role: l.role, name: l.name, ...(await act(what, repo, l, login, body.readOnly === true, gh)) } : l)));
  const failed = results.filter((r): r is Refusal & Outcome => !r.ok);
  const state = failed.length === 0 ? "done" : failed.length === results.length ? "failed" : "partial";
  ctx.audit.record({ action: `project.members.${what}`, session: ctx.session, device: ctx.device, detail: { path: repo, login, state, results: results.map((r) => ({ repo: r.name, outcome: r.ok ? r.state : r.kind })) } });
  if (what !== "invite" && results.every((r) => r.ok && r.state === "absent")) return ctx.json({ ok: false, kind: "absent", error: "this account is not on the project any more", results }, 404);
  if (state === "failed") return ctx.json({ ok: false, state, kind: failed[0]!.kind, error: failed[0]!.error, results }, 409);
  const toAccept = results.flatMap((r) => (r.ok && (r.state === "invited" || r.state === "already-invited") ? [r.role] : []));
  return ctx.json({ ok: state === "done", state, results, ...(what === "invite" ? { message: message(all, toAccept, body.lang) } : {}) });
}

/** Before a removal: what it cuts, and what no removal takes back. Writes nothing. */
async function beforeRemoval(ctx: BoardContext, repo: string, login: string, gh: GitRunner): Promise<Response> {
  const targets = await targetsOf(ctx, repo);
  const unmanaged = targets.map((t) => t.slug).filter((s) => typeof s !== "string");
  if (unmanaged.length === targets.length) return ctx.json(unmanaged[0], 409);
  const [me, looks] = await Promise.all([viewer(repo, gh), Promise.all(targets.map((t) => look(repo, t, gh)))]);
  if (!me.ok) return ctx.json(me, 409);
  const kept = shielded(looks, login, me.login);
  if (kept) return ctx.json({ ok: false, ...kept }, 409);
  const account = looks.flatMap((l) => (l.ok ? [memberOf(l, login) ?? pendingOf(l, login)?.account ?? null] : [])).find((a) => a);
  if (!account && looks.every((l) => l.ok)) return ctx.json({ ok: false, kind: "absent", error: "this account is not on the project any more" }, 404);
  const person = account ? (await matcher(ctx, repo))(account) : null;
  const theirs = (email: string | null | undefined) => !!email && !!person?.emails.some((e) => same(e, email));

  const paired = ctx.peers?.view?.();
  // Tailscale names a person by an e-mail address, or `<login>@github`.
  const machine = (l: string | null) => theirs(l) || (l !== null && same(l, `${login}@github`));
  return ctx.json({
    ok: true,
    login: account?.login ?? login,
    person: shown(person),
    repos: looks.map((l) =>
      l.ok
        ? { ok: true, role: l.role, name: l.name, canManage: l.canManage, state: memberOf(l, login) ? "member" : pendingOf(l, login) ? "invited" : "absent", privateForksDeleted: l.private, organization: l.canReadOnly }
        : l,
    ),
    // A pairing is another door (ADR 0051): removing from GitHub leaves it open. Null: could not be read.
    machines:
      paired && !paired.error
        ? { theirs: paired.inbound.filter((p) => machine(p.login)).map((p) => p.name), unknown: paired.inbound.filter((p) => !machine(p.login)).map((p) => p.name) }
        : null,
    // Null: the account is matched to nobody on the board, so whose cards they are is not known.
    cards:
      person &&
      ctx.db
        .listCards()
        .filter((c) => c.repoPath === repo && c.status !== "done")
        .map((c) => ({ id: c.id, title: c.title, status: c.status, assigned: theirs(c.assignee), held: theirs(c.claim?.by) }))
        .filter((c) => c.assigned || c.held),
    downloadedStays: true,
  });
}

// ── the routes ──

const ROUTE = "/api/projects/members";
const GESTURES: Record<string, Gesture> = { "/api/projects/members/invite": "invite", "/api/projects/members/cancel": "cancel", "/api/projects/members/remove": "remove" };
const MESSAGE_ROUTE = "/api/projects/members/message";
/** It ends up in a path of GitHub's API. The underscore is an enterprise-managed account's. */
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/;
const FIELDS: Record<Gesture, string[]> = { invite: ["repo", "login", "on", "readOnly", "lang"], cancel: ["repo", "login", "on"], remove: ["repo", "login", "on"] };

export async function handleMembersRoute(pathname: string, req: Request, ctx: BoardContext, gh: GitRunner = runGh): Promise<Response | null> {
  const what = GESTURES[pathname];
  if (!what && pathname !== ROUTE && pathname !== MESSAGE_ROUTE) return null;
  const reads = req.method === "GET";
  if (reads ? what === "invite" || what === "cancel" : req.method !== "POST" || !what) return ctx.text("method not allowed", 405);
  if (!reads && req.headers.get(PANE_HEADER)?.trim()) return ctx.text("who is on the project is the operator's to decide — an agent pane may not", 403);
  const denied = ctx.guard(reads ? "read" : "write");
  if (denied) return denied;

  const query = new URL(req.url).searchParams;
  const raw: unknown = reads ? Object.fromEntries(query) : await req.json().catch(() => null);
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  // Refused, not ignored: a body that names a repository would otherwise seem to be obeyed.
  const extra = reads ? undefined : Object.keys(body).find((k) => !FIELDS[what!].includes(k));
  if (extra !== undefined) return ctx.text(`unknown field ${JSON.stringify(extra)}`, 400);
  if (body.readOnly !== undefined && typeof body.readOnly !== "boolean") return ctx.text("readOnly must be true or false", 400);
  const repo = body.repo;
  if (typeof repo !== "string" || !(reposOf(ctx.db).has(repo) || ctx.db.repoShare(repo))) return ctx.text("unknown project", 404);

  if (pathname === ROUTE) return list(ctx, repo, gh);
  if (pathname === MESSAGE_ROUTE) {
    const text = message(await targetsOf(ctx, repo), ["code", "board"], body.lang);
    return text ? ctx.json({ ok: true, message: text }) : ctx.json({ ok: false, kind: "address", error: "this project's repository has no address another machine can use" }, 409);
  }
  const login = typeof body.login === "string" ? body.login.trim().replace(/^@/, "") : "";
  if (!LOGIN.test(login)) return ctx.json({ ok: false, kind: "login", error: "this is not a GitHub login: letters, digits and dashes, not an e-mail address" }, 400);
  return reads ? beforeRemoval(ctx, repo, login, gh) : gesture(what!, ctx, repo, login, body, gh);
}
