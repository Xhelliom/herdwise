import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitFreeEnv } from "../scripts/test-env.ts";

import { handleBoardRoute, isBoardPath } from "./board-routes.ts";
import { BoardDb } from "./db.ts";
import { cloneRepo, joinFailure, journalFailure } from "./git.ts";
import { Hlc } from "./journal.ts";
import { JournalSync } from "./journal-sync.ts";
import { joinLine, parseInvitation, type JoinJob } from "./project-join.ts";
import { visibilityProbe } from "./remote-visibility.ts";
import type { EngineSnapshot } from "./state-engine.ts";

// ADR 0093: joining a project. The remotes are real bare repositories, reached by the real git over a
// stand-in `ssh` that runs the server side here: the addresses are the ones a person pastes.

const SNAP: EngineSnapshot = { agents: [], shellPanes: [], workspaces: [], tabs: [], bridge: "connected" };
const CODE = "git@code.test:team/app.git";
const BOARD = "git@code.test:team/app-board.git";
const ENV = ["GIT_SSH_COMMAND", "GIT_CONFIG_GLOBAL"] as const;
const before = ENV.map((k) => process.env[k]);
const probe = { ...visibilityProbe };

let root = "";
let home = "";

function sh(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { cwd, env: { ...gitFreeEnv, GIT_CONFIG_GLOBAL: join(root, "gitconfig") } });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString();
}
const bare = (name: string) => join(root, "srv", "team", name);
/** Everything under the operator's folder, to tell « nothing was written » and « nothing is left ». */
const tree = () => (readdirSync(home, { recursive: true }) as string[]).sort();
const flag = (name: string, on = true) => (on ? writeFileSync(join(root, name), "") : rmSync(join(root, name), { force: true }));

beforeAll(() => {
  visibilityProbe.address = async () => "unknown";
});
afterAll(() => {
  Object.assign(visibilityProbe, probe);
  ENV.forEach((k, i) => (before[i] === undefined ? delete process.env[k] : (process.env[k] = before[i])));
});

beforeEach(() => {
  visibilityProbe.address = async () => "unknown";
  root = realpathSync(mkdtempSync(join(tmpdir(), "project-join-")));
  home = join(root, "home");
  mkdirSync(home);
  mkdirSync(join(root, "srv"));
  const ssh = join(root, "ssh");
  writeFileSync(
    ssh,
    `#!/bin/sh
echo "$@" >> '${root}/ssh.log'
for last; do host="$prev"; prev="$last"; done
case "$host" in
  *denied.test) echo "git@denied.test: Permission denied (publickey)." >&2; echo "fatal: Could not read from remote repository." >&2; exit 255;;
  *offline.test) echo "ssh: Could not resolve hostname offline.test: Name or service not known" >&2; echo "fatal: Could not read from remote repository." >&2; exit 255;;
esac
[ -e '${root}/hang' ] && exec sleep 20
[ -e '${root}/offline' ] && { echo "ssh: connect to host code.test port 22: Connection refused" >&2; exit 255; }
cd '${root}/srv' && eval "$last"
`,
  );
  chmodSync(ssh, 0o755);
  // `core.hooksPath` relative: a global setting that makes any clone's own files its hooks.
  writeFileSync(join(root, "gitconfig"), "[user]\n\tname = Me\n\temail = me@private.test\n[core]\n\thooksPath = hooks\n[init]\n\tdefaultBranch = main\n");
  process.env.GIT_SSH_COMMAND = `'${ssh}'`;
  process.env.GIT_CONFIG_GLOBAL = join(root, "gitconfig");
  // The code: a hook and a submodule a clone must neither run nor fetch.
  const seed = join(root, "seed");
  sh(root, "init", "-q", seed);
  mkdirSync(join(seed, "hooks"));
  writeFileSync(join(seed, "hooks/post-checkout"), `#!/bin/sh\ntouch '${root}/hook-ran'\n`, { mode: 0o755 });
  writeFileSync(join(seed, "package.json"), `{"scripts":{"postinstall":"touch '${root}/install-ran'"},"dependencies":{"x":"file:./x"}}`);
  writeFileSync(join(seed, ".gitmodules"), `[submodule "sub"]\n\tpath = sub\n\turl = git@code.test:team/sub.git\n`);
  sh(seed, "add", ".");
  sh(seed, "update-index", "--add", "--cacheinfo", "160000,1111111111111111111111111111111111111111,sub");
  sh(seed, "commit", "-q", "--no-verify", "-m", "code");
  sh(root, "clone", "-q", "--bare", seed, bare("app.git"));
  sh(root, "init", "-q", "--bare", bare("app-board.git"));
});

/** Another member shares a board holding one card, from their own clone. */
async function share(name: string, title = "theirs") {
  const peer = mkdtempSync(join(root, "peer-"));
  sh(peer, "init", "-q");
  sh(peer, "remote", "add", "origin", bare(name));
  const db = new BoardDb(":memory:");
  db.createCard({ title, repoPath: peer });
  expect(await new JournalSync(db, new Hlc("bbbbbbbbbbbb", () => 1_000_000)).activate(peer, "origin", async () => "b")).toMatchObject({ ok: true, pushed: true });
}

function install() {
  const stateDir = join(root, "state");
  mkdirSync(stateDir, { recursive: true });
  const db = new BoardDb(":memory:");
  new JournalSync(db, new Hlc("aaaaaaaaaaaa", () => 2_000_000), undefined, () => 2_000_000);
  const audit: unknown[] = [];
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}, guard: () => Response | null = () => null) => {
    const r = (await handleBoardRoute(path, new Request(`http://x${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers }), {
      db, engine: { current: () => SNAP }, cfg: { stateDir, boardRepoRoots: [home] }, audit: { record: (e: unknown) => audit.push(e) }, session: "s", device: null, guard,
      json: (data: unknown, status = 200) => Response.json(data, { status }),
      text: (text: string, status: number) => new Response(text, { status }),
    } as never))!;
    const text = await r.text();
    return { status: r.status, body: r.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text };
  };
  const check = async (invitation: string) => (await call("POST", "/api/projects/join/check", { invitation })).body;
  const ended = async (): Promise<JoinJob> => {
    for (;;) {
      const { job } = (await call("GET", "/api/projects/join")).body;
      if (job.state !== "running") return job;
      await Bun.sleep(10);
    }
  };
  /** Accept: the job once it has ended, or the refusal. */
  const accept = async (body: Record<string, unknown>) => {
    const r = await call("POST", "/api/projects/join", body);
    return r.status === 202 ? { status: 202, body: await ended() } : r;
  };
  return { db, stateDir, audit, call, check, accept, ended };
}
const states = (job: JoinJob): Record<string, string> => Object.fromEntries(job.steps.map((s) => [s.id, s.state]));
const DONE = { clone: "done", project: "done", backup: "done", board: "done" };
const app = () => join(home, "app");

// ── the invitation ──

test("an invitation is an address, or a message holding one Herdwise-Join line", () => {
  expect(parseInvitation(`  ${CODE}\n`)).toEqual({ code: CODE, board: CODE });
  expect(parseInvitation(`Hi!\n> Herdwise-Join: code=https://h.test/a/b board=${BOARD}\nSee you`)).toEqual({ code: "https://h.test/a/b", board: BOARD });
  expect(parseInvitation(joinLine(CODE, BOARD))).toEqual({ code: CODE, board: BOARD });
  expect(parseInvitation(joinLine(CODE, CODE))).toEqual({ code: CODE, board: CODE });
  for (const bad of ["", "come and join us", "Herdwise-Join: board=https://h.test/a/b", `Herdwise-Join: code=${CODE} code=${BOARD}`, `${joinLine(CODE, CODE)}\n${joinLine(BOARD, BOARD)}`])
    expect(parseInvitation(bad)).toHaveProperty("error");
});

test("https and ssh addresses only, without credentials", () => {
  for (const ok of ["https://h.test/a/b.git", "https://h.test:8443/a/b", "ssh://git@h.test:2222/a/b.git", "ssh://h.test/a/b", "git@h.test:a/b.git", "git@h.test:/srv/b.git"])
    expect(parseInvitation(ok)).toEqual({ code: ok, board: ok });
  const bad = [
    "file:///etc", "/etc/repo", "../repo", "C:\\repo", "http://h.test/a/b", "git://h.test/a/b", "ext::sh", "git@ext::sh", "ext::ssh://h.test/a",
    "-oProxyCommand=x", "--upload-pack=x", "ssh://-oProxyCommand=x/a", "ssh://%2DoProxyCommand=x/a", "git@-oProxyCommand=x:a", "-o@h.test:a", "git@h.test:-a",
    "https://me:s3cret@h.test/a/b", "https://s3cret@h.test/a/b", "ssh://git:s3cret@h.test/a/b", "https://h.test/a/b?private_token=s3cret", "https://h.test/a/b#s3cret",
    "https://h.test/a%0ab", "https://h.test/", "git@h.test:a\0b",
  ];
  for (const url of bad) {
    for (const said of [url, `Herdwise-Join: code=${CODE} board=${url}`]) {
      const r = parseInvitation(said);
      expect([url, "error" in r]).toEqual([url, true]);
      expect(JSON.stringify(r)).not.toContain("s3cret");
    }
  }
});

// ── check ──

test("a valid address gives the whole preview, and nothing is written", async () => {
  await share("app.git");
  const s = install();
  const seen = tree();
  expect(await s.check(CODE)).toEqual({
    ok: true,
    code: { address: CODE, access: { state: "yes" }, visibility: "unknown" },
    board: { address: CODE, separate: false, access: { state: "yes" }, found: true, visibility: "unknown" },
    clone: null,
    folder: { path: app(), known: true },
    identity: { name: "Me", email: "me@private.test" },
  });
  expect(await s.check(joinLine(CODE, BOARD))).toMatchObject({ board: { address: BOARD, separate: true, access: { state: "yes" }, found: false } });
  expect(tree()).toEqual(seen);
  expect(readdirSync(s.stateDir)).toEqual([]);
  expect(s.db.listedRepos()).toEqual([]);
  expect((await s.call("GET", "/api/projects/join")).body.job?.state).not.toBe("running");
});

test("no git identity is said, and a taken folder is never the one proposed", async () => {
  writeFileSync(join(root, "gitconfig"), "");
  const s = install();
  mkdirSync(app());
  writeFileSync(join(app(), "notes"), "");
  s.db.createCard({ title: "a project once here", repoPath: join(home, "app-2") });
  expect(await s.check(CODE)).toMatchObject({ identity: { name: null, email: null }, folder: { path: join(home, "app-3") } });
});

test("access to the code and to the board are told apart, and refused is not offline", async () => {
  const s = install();
  const seen = await s.check(joinLine("git@denied.test:a/b.git", "git@offline.test:a/b.git"));
  expect(seen.code.access).toMatchObject({ state: "no", kind: "refused" });
  expect(seen.board).toMatchObject({ access: { state: "unknown", kind: "offline" }, found: null });
  expect(seen.code.access.reason).not.toBe(seen.board.access.reason);
  expect((await s.check("git@code.test:team/none.git")).code.access).toMatchObject({ state: "no", kind: "refused" });

  const kind = (out: string) => joinFailure(out).kind;
  expect(kind("remote: Repository not found.\nfatal: repository 'https://github.com/a/b/' not found")).toBe("refused");
  expect(kind("fatal: could not read Username for 'https://github.com': terminal prompts disabled")).toBe("refused");
  expect(kind("fatal: unable to access 'https://h/': The requested URL returned error: 403")).toBe("refused");
  expect(kind("fatal: unable to access 'https://h/': Could not resolve host: h")).toBe("offline");
  expect(kind("Host key verification failed.\nfatal: Could not read from remote repository.")).toBe("host-key");
  expect(kind("git clone: timed out after 5 s")).toBe("timeout");
  // The shared board's own sentence, when connecting it fails (journalFailure).
  expect(kind(journalFailure("remote: Repository not found.").error)).toBe("refused");
  expect(joinFailure("fatal: odd me:s3cret@h.test me@private.test").error).not.toMatch(/s3cret|me@/);
});

// ── join ──

test("joining clones, adds the project and connects the board of the same repository", async () => {
  await share("app.git");
  const s = install();
  const { body: job } = await s.accept({ invitation: CODE, path: app() });
  expect(job).toMatchObject({ state: "done", path: app() });
  expect(states(job)).toEqual(DONE);
  expect(s.db.listedRepos()).toEqual([app()]);
  expect(s.db.repoShare(app())).toBe("origin");
  expect(s.db.listCards().map((c) => c.title)).toEqual(["theirs"]);
  expect(readdirSync(join(s.stateDir, "backups"))).toHaveLength(1);
  expect(sh(app(), "remote", "get-url", "origin").trim()).toBe(CODE);
  expect(readdirSync(home)).toEqual(["app"]);
  // Nothing of the repository ran, nothing was installed, no submodule was fetched.
  expect(existsSync(join(root, "hook-ran"))).toBe(false);
  expect(existsSync(join(root, "install-ran"))).toBe(false);
  expect(existsSync(join(app(), "node_modules"))).toBe(false);
  expect(readdirSync(join(app(), "sub"))).toEqual([]);
  expect(readFileSync(join(root, "ssh.log"), "utf8")).not.toContain("sub.git");
});

test("a board in its own repository becomes a second remote of the clone", async () => {
  await share("app-board.git");
  const s = install();
  const { body: job } = await s.accept({ invitation: joinLine(CODE, BOARD), path: app() });
  expect(states(job)).toEqual(DONE);
  expect(s.db.repoShare(app())).toBe("board");
  expect(sh(app(), "remote", "get-url", "board").trim()).toBe(BOARD);
  expect(s.db.listCards().map((c) => c.title)).toEqual(["theirs"]);
  expect(sh(bare("app.git"), "for-each-ref", "refs/heads/herdwise-board")).toBe("");
});

test("a clone already here is reused, neither cloned again nor changed", async () => {
  await share("app.git");
  const s = install();
  const mine = join(home, "deep", "mine");
  mkdirSync(join(home, "deep"));
  sh(home, "clone", "-q", bare("app.git"), mine);
  sh(mine, "remote", "set-url", "origin", "git@code.test:team/app");
  writeFileSync(join(mine, "package.json"), "being edited");
  const look = () => [sh(mine, "rev-parse", "HEAD"), sh(mine, "status", "--porcelain"), sh(mine, "for-each-ref", "refs/heads", "refs/remotes"), readFileSync(join(mine, ".git/config"), "utf8")];
  const was = look();

  expect(await s.check(CODE)).toMatchObject({ folder: null, clone: { path: mine, shared: false, needsHistory: false, sharedOn: null }, code: { access: { state: "yes" } } });
  const { body: job } = await s.accept({ invitation: CODE, path: app() });
  expect(job).toMatchObject({ state: "done", path: mine });
  expect(look()).toEqual(was);
  expect(readdirSync(home)).toEqual(["deep"]);
  expect(s.db.repoShare(mine)).toBe("origin");

  // Joined already: nothing is done twice, not even a backup.
  expect(await s.check(CODE)).toMatchObject({ clone: { shared: true } });
  expect((await s.accept({ invitation: CODE })).body).toMatchObject({ state: "done" });
  expect(readdirSync(join(s.stateDir, "backups"))).toHaveLength(1);
});

test("a clone shared elsewhere: the preview says it, joining asks what goes and never picks", async () => {
  await share("app-board.git");
  const s = install();
  sh(home, "clone", "-q", CODE.replace("git@code.test:team", join(root, "srv/team")), app());
  sh(app(), "remote", "set-url", "origin", CODE);
  sh(app(), "remote", "add", "old", bare("app.git"));
  s.db.createCard({ title: "mine", repoPath: app() });
  expect((await s.call("POST", "/api/repos/share", { path: app(), remote: "origin" })).body).toMatchObject({ ok: true });

  const invitation = joinLine(CODE, BOARD);
  expect(await s.check(invitation)).toMatchObject({ clone: { path: app(), shared: false, needsHistory: true, sharedOn: "code.test/team/app" } });
  expect(await s.accept({ invitation })).toMatchObject({ status: 409, body: { kind: "history" } });
  expect((await s.accept({ invitation, history: "some" })).status).toBe(400);
  expect(s.db.repoShare(app())).toBe("origin");
  expect(sh(app(), "remote")).not.toContain("board");

  expect(states((await s.accept({ invitation, history: "now" })).body)).toEqual(DONE);
  expect(s.db.repoShare(app())).toBe("board");
  expect(s.db.listCards().map((c) => c.title).sort()).toEqual(["mine", "theirs"]);
});

test("a public board is refused without the explicit agreement", async () => {
  await share("app.git");
  const s = install();
  visibilityProbe.address = async () => "public";
  expect((await s.check(CODE)).board.visibility).toBe("public");
  expect(await s.accept({ invitation: CODE, path: app() })).toMatchObject({ status: 409, body: { kind: "public" } });
  expect(tree()).toEqual([]);
  expect((await s.accept({ invitation: CODE, path: app(), acceptPublic: true })).body).toMatchObject({ state: "done" });
});

test("the board is shared by the gesture only: added without sharing, or no board there, nothing is", async () => {
  await share("app.git");
  const s = install();
  const { body: job } = await s.accept({ invitation: CODE, path: app(), share: false });
  expect(job.state).toBe("done");
  expect(states(job)).toEqual({ clone: "done", project: "done" });
  expect(s.db.repoShare(app())).toBeNull();
  expect(sh(app(), "for-each-ref", "refs/collie-board")).toBe("");

  // Joining never creates a board where there is none.
  const none = (await s.accept({ invitation: joinLine(CODE, BOARD) })).body;
  expect(none.steps.at(-1)).toMatchObject({ id: "board", state: "failed", kind: "no-board" });
  expect(sh(bare("app-board.git"), "for-each-ref")).toBe("");
  expect(sh(app(), "remote").trim()).toBe("origin");
});

// ── failures, and picking up ──

test("a failed clone says why, leaves nothing, and is picked up", async () => {
  await share("app.git");
  const s = install();
  const path = join(home, "new", "folder", "app");
  flag("offline");
  const { body: job } = await s.accept({ invitation: CODE, path });
  expect(job.state).toBe("failed");
  expect(job.steps[0]).toMatchObject({ id: "clone", state: "failed", kind: "offline" });
  expect(states(job)).toMatchObject({ project: "pending", backup: "pending", board: "pending" });
  expect(tree()).toEqual([]);
  expect(s.db.listedRepos()).toEqual([]);

  flag("offline", false);
  expect(states((await s.accept(job.request)).body)).toEqual(DONE);
  const refused = (await s.accept({ invitation: "git@denied.test:a/b.git", path: join(home, "b") })).body;
  expect(refused.steps[0]).toMatchObject({ state: "failed", kind: "refused" });
});

test("a failed backup shares nothing, and is picked up without cloning again", async () => {
  await share("app-board.git");
  const s = install();
  writeFileSync(join(s.stateDir, "backups"), "in the way");
  const invitation = joinLine(CODE, BOARD);
  const { body: job } = await s.accept({ invitation, path: app() });
  expect(states(job)).toEqual({ clone: "done", project: "done", backup: "failed", board: "pending" });
  expect(job.steps[2]!.reason).toBeTruthy();
  expect(s.db.repoShare(app())).toBeNull();
  expect(sh(app(), "remote").trim()).toBe("origin");

  rmSync(join(s.stateDir, "backups"));
  writeFileSync(join(app(), "mine"), "written since");
  expect(states((await s.accept(job.request)).body)).toEqual(DONE);
  expect(existsSync(join(app(), "mine"))).toBe(true);
});

test("a board that cannot be connected keeps what is done, leaves no remote, and is picked up", async () => {
  const s = install();
  // A branch of that name which is not a board: refused by the activation itself, after the backup.
  sh(join(root, "seed"), "push", "-q", "--no-verify", bare("app-board.git"), "HEAD:refs/heads/herdwise-board");
  const invitation = joinLine(CODE, BOARD);
  const { body: job } = await s.accept({ invitation, path: app() });
  expect(states(job)).toEqual({ clone: "done", project: "done", backup: "done", board: "failed" });
  expect(job.steps[3]!.reason).toBeTruthy();
  expect(s.db.repoShare(app())).toBeNull();
  expect(sh(app(), "remote").trim()).toBe("origin");

  sh(bare("app-board.git"), "update-ref", "-d", "refs/heads/herdwise-board");
  await share("app-board.git");
  new JournalSync(s.db, new Hlc("aaaaaaaaaaaa", () => 2_000_000), undefined, () => 2_000_000);
  expect(states((await s.accept(job.request)).body)).toEqual(DONE);
  // The board had not moved since: its backup still holds, no second one.
  expect(readdirSync(join(s.stateDir, "backups"))).toHaveLength(1);
});

// ── security ──

test("the operator's gesture alone: a pane is refused on every method, and the write gate holds", async () => {
  const s = install();
  const pane = { "x-herdwise-pane": "p1" };
  expect(isBoardPath("/api/projects/join/check")).toBe(true);
  for (const [method, path] of [["POST", "/api/projects/join/check"], ["POST", "/api/projects/join"], ["GET", "/api/projects/join"], ["DELETE", "/api/projects/join"]] as const) {
    const body = method === "POST" ? { invitation: CODE, path: app() } : undefined;
    expect((await s.call(method, path, body, pane)).status).toBe(403);
    expect((await s.call(method, path, body, {}, () => new Response("no", { status: 403 }))).status).toBe(403);
  }
  expect(tree()).toEqual([]);
  expect(existsSync(join(root, "ssh.log"))).toBe(false);
  expect((await s.accept({ invitation: "file:///etc", path: app() })).status).toBe(400);
});

test("the folder is under a known root or confirmed, and never one that holds something", async () => {
  const s = install();
  const outside = join(root, "elsewhere", "app");
  symlinkSync(root, join(home, "link"));
  for (const path of [outside, join(home, "..", "elsewhere"), join(home, "link", "elsewhere")])
    expect(await s.accept({ invitation: CODE, path, share: false })).toMatchObject({ status: 409, body: { kind: "folder-unconfirmed" } });
  rmSync(join(home, "link"));
  for (const path of [undefined, "app", "~/app", home]) expect((await s.accept({ invitation: CODE, path, share: false })).status).toBeGreaterThanOrEqual(400);

  mkdirSync(app());
  writeFileSync(join(app(), "precious"), "x");
  expect(await s.accept({ invitation: CODE, path: app(), share: false })).toMatchObject({ status: 409, body: { kind: "folder-taken" } });
  s.db.createCard({ title: "another project's", repoPath: join(home, "gone") });
  expect(await s.accept({ invitation: CODE, path: join(home, "gone"), share: false })).toMatchObject({ status: 409, body: { kind: "folder-taken" } });
  expect(tree()).toEqual(["app", "app/precious"]);

  mkdirSync(join(home, "empty"));
  expect((await s.accept({ invitation: CODE, path: join(home, "empty"), share: false })).body).toMatchObject({ state: "done" });
  rmSync(join(home, "empty"), { recursive: true });
  expect((await s.accept({ invitation: CODE, path: outside, confirmFolder: true, share: false })).body).toMatchObject({ state: "done", path: outside });
});

test("a folder filled while the clone was running is left alone", async () => {
  const s = install();
  flag("hang");
  await s.call("POST", "/api/projects/join", { invitation: CODE, path: app(), share: false });
  expect(await s.call("POST", "/api/projects/join", { invitation: CODE, path: app() })).toMatchObject({ status: 409, body: { kind: "busy" } });
  await s.call("DELETE", "/api/projects/join");
  await s.ended();
  flag("hang", false);
  await s.call("POST", "/api/projects/join", { invitation: CODE, path: app(), share: false });
  mkdirSync(app(), { recursive: true });
  writeFileSync(join(app(), "precious"), "x");
  expect((await s.ended()).steps[0]).toMatchObject({ state: "failed", kind: "folder-taken" });
  expect(tree()).toEqual(["app", "app/precious"]);
});

test("cancelling stops the clone and leaves nothing; there is nothing to cancel otherwise", async () => {
  const s = install();
  flag("hang");
  await s.call("POST", "/api/projects/join", { invitation: CODE, path: app() });
  while (!existsSync(join(root, "ssh.log"))) await Bun.sleep(10);
  expect((await s.call("DELETE", "/api/projects/join")).status).toBe(200);
  expect((await s.ended()).steps[0]).toMatchObject({ state: "failed", kind: "cancelled" });
  expect(tree()).toEqual([]);
  expect((await s.call("DELETE", "/api/projects/join")).status).toBe(409);
});

test("a clone has a time limit, asks nothing, and git itself refuses any other transport", async () => {
  flag("hang");
  const started = Date.now();
  expect(await cloneRepo(CODE, join(home, "x"), undefined, 300)).toMatchObject({ ok: false, kind: "timeout" });
  expect(Date.now() - started).toBeLessThan(10_000);
  expect(readFileSync(join(root, "ssh.log"), "utf8")).toContain("BatchMode=yes");
  flag("hang", false);
  // Past the address check on purpose: a rewrite rule or a redirect must not reach them either.
  for (const url of [bare("app.git"), `file://${bare("app.git")}`, `ext::touch ${root}/ext-ran`]) expect(await cloneRepo(url, join(home, "x"))).toMatchObject({ ok: false });
  expect(existsSync(join(root, "ext-ran"))).toBe(false);
  expect(tree()).toEqual([]);
});

test("no e-mail and no credential reaches the audit log or the console", async () => {
  await share("app.git");
  const s = install();
  const said: unknown[] = [];
  const consoles = { log: console.log, warn: console.warn, error: console.error };
  for (const k of ["log", "warn", "error"] as const) console[k] = (...a: unknown[]) => void said.push(a);
  try {
    await s.accept({ invitation: "https://me:s3cret@code.test/team/app", path: app() });
    await s.check("https://me:s3cret@code.test/team/app");
    await s.accept({ invitation: "git@denied.test:a/b.git", path: app() });
    await s.accept({ invitation: CODE, path: app() });
  } finally {
    Object.assign(console, consoles);
  }
  const logs = JSON.stringify([s.audit, said]);
  expect(logs).toContain("code.test/team/app");
  expect(logs).not.toMatch(/s3cret|@/);
});
