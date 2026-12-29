import { afterAll, afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { APART_RULE, apartRule, boardApart, outwardCard } from "./board-apart.ts";
import { handleBoardRoute, PANE_HEADER } from "./board-routes.ts";
import { BoardDb, type Card, type Run } from "./db.ts";
import { runGit, type GitRunner } from "./git.ts";
import { prForCard } from "./integrate.ts";
import { foldIntoLot, lotPrCard } from "./lot.ts";
import { runMergePlan } from "./merge-plan.ts";
import { exportPlanAtLotEnd } from "./plan-export.ts";
import { promote } from "./promote.ts";
import { visibilityProbe, type Visibility } from "./remote-visibility.ts";

const dirs: string[] = [];
afterAll(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
});
const askGitHub = visibilityProbe.ask;
afterEach(() => {
  visibilityProbe.ask = askGitHub;
});

const git = async (args: string[], cwd: string) => {
  const r = await runGit(args, cwd);
  if (!r.ok) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

type Where = "apart" | "code" | "none";
const SECRET = "SECRET-REQUEST";
const CRITERION = "SECRET-CRITERION";

/** A code repo, a second one for the board, one finished-looking card on its branch. No network, `gh` faked. */
async function setup(where: Where) {
  const root = await mkdtemp(join(tmpdir(), "herdwise-apart-"));
  dirs.push(root);
  const repo = join(root, "repo");
  await git(["init", "-q", "--bare", "-b", "main", "code.git"], root);
  await git(["init", "-q", "--bare", "-b", "main", "board.git"], root);
  await git(["init", "-q", "-b", "main", repo], root);
  for (const [k, v] of [["user.email", "t@t"], ["user.name", "t"], ["commit.gpgsign", "false"]]) await git(["config", k!, v!], repo);
  await git(["commit", "-q", "--allow-empty", "-m", "init"], repo);
  await git(["remote", "add", "origin", join(root, "code.git")], repo);
  // Same address under another name for « code »: the name must not decide.
  await git(["remote", "add", "board", join(root, where === "code" ? "code.git" : "board.git")], repo);
  await git(["push", "-q", "-u", "origin", "main"], repo);
  await git(["checkout", "-q", "-b", "board/x"], repo);
  await Bun.write(join(repo, "x.ts"), "export {};\n");
  await git(["add", "."], repo);
  await git(["commit", "-q", "-m", "x"], repo);
  await git(["checkout", "-q", "main"], repo);

  const db = new BoardDb(":memory:");
  const made = db.createCard({ title: "The title", spec: `${SECRET}\nmore`, acceptance: [CRITERION], repoPath: repo, baseRef: "main" });
  db.patchCard(made.id, { branch: "board/x" });
  if (where !== "none") db.setRepoShare(repo, "board");
  const calls: string[][] = [];
  const gh: GitRunner = async (args) => (calls.push(args), { ok: true, stdout: args[1] === "list" ? "[]" : "https://github.com/o/r/pull/9\n", stderr: "" });
  const created = () => calls.filter((c) => c[0] === "pr" && c[1] === "create");
  const body = () => created()[0]![created()[0]!.indexOf("--body") + 1]!;
  return { root, repo, db, card: db.getCard(made.id)!, gh, calls, created, body };
}

describe("boardApart — the addresses decide, not the remote's name", () => {
  const remotes = (r: Record<string, string[]>): GitRunner => async () => ({
    ok: true,
    stderr: "",
    stdout: Object.entries(r).flatMap(([n, urls]) => urls.map((u) => `remote.${n}.url\n${u}\0`)).join(""),
  });
  const on = (share: string | null) => ({ repoShare: () => share });

  it("not shared: no, without asking git", async () => {
    const never: GitRunner = async () => {
      throw new Error("no git");
    };
    expect(await boardApart(on(null), "/r", never)).toBe(false);
    expect(await boardApart(on("origin"), null, never)).toBe(false);
  });

  it("the same repository under another name or protocol: no", async () => {
    const same = remotes({ origin: ["git@github.com:o/app.git"], board: ["https://github.com/O/app"] });
    expect(await boardApart(on("board"), "/r", same)).toBe(false);
    expect(await boardApart(on("origin"), "/r", same)).toBe(false);
    expect(await boardApart(on("github"), "/r", remotes({ github: ["git@github.com:o/app.git"] }))).toBe(false);
  });

  it("another repository, or a doubt: yes", async () => {
    expect(await boardApart(on("board"), "/r", remotes({ origin: ["git@github.com:o/app.git"], board: ["git@github.com:o/app-board.git"] }))).toBe(true);
    expect(await boardApart(on("board"), "/r", remotes({ origin: ["git@github.com:o/app.git"], board: ["git@github.com:o/app.git", "git@github.com:o/other.git"] }))).toBe(true);
    expect(await boardApart(on("gone"), "/r", remotes({ origin: ["git@github.com:o/app.git"] }))).toBe(true);
    expect(await boardApart(on("origin"), "/r", async () => ({ ok: false, stdout: "", stderr: "x" }))).toBe(true);
  });
});

describe("the plan PR at a lot's end", () => {
  const end = async (where: Where, choice?: boolean) => {
    const t = await setup(where);
    if (choice !== undefined) t.db.setPlanExport(t.repo, choice);
    const run = t.db.createRun({ repoPath: t.repo, cardIds: [t.card.id], foldInCap: 0, name: "L" }) as Run;
    const r = await exportPlanAtLotEnd(t.db, run, runGit, t.gh);
    return { r, opened: t.created().length, pushed: await git(["branch", "--list", "board/plan-*"], join(t.root, "code.git")) };
  };

  it("board apart, no choice made: nothing pushed, no PR", async () => {
    expect(await end("apart")).toEqual({ r: { ok: true, skipped: expect.any(String) }, opened: 0, pushed: "" });
  });
  it("board apart: the operator's choice is kept, either way", async () => {
    expect((await end("apart", true)).opened).toBe(1);
    expect((await end("apart", false)).opened).toBe(0);
  });
  it("not shared, or shared in the code's repository: a PR as before", async () => {
    expect((await end("none")).opened).toBe(1);
    expect((await end("code")).opened).toBe(1);
    expect((await end("code", false)).opened).toBe(0);
  });
});

describe("what the board writes on a PR and its commits", () => {
  const expectRef = (text: string, card: Card) => {
    expect(text).toContain(`Carte Herdwise ${card.id.slice(0, 8)}`);
    expect(text).not.toContain("SECRET");
  };

  it("board apart: a card's PR says its number only", async () => {
    const t = await setup("apart");
    expect(await prForCard(t.db, t.card, {}, t.gh)).toMatchObject({ ok: true });
    expect(t.body()).toBe(`Carte Herdwise ${t.card.id.slice(0, 8)}`);
    expect(t.created()[0]).toContain("The title");
    expectRef((await runMergePlan(t.db, t.card, async () => [])).body!, t.card);
  });

  it("board apart: a lot's PR and the commit laid on its branch too", async () => {
    const t = await setup("apart");
    await git(["branch", "board/lot-l", "main"], t.repo);
    expect(await foldIntoLot(t.repo, "board/lot-l", "board/x", await outwardCard(t.db, t.card))).toEqual({ ok: true, merged: true });
    expectRef(await git(["log", "-1", "--format=%B", "board/lot-l"], t.repo), t.card);
    const view = lotPrCard({ integration: "lot", lotBranch: "board/lot-l", lotBase: "main" }, t.card);
    expect(await prForCard(t.db, view, {}, t.gh)).toMatchObject({ ok: true });
    expect(t.created()[0]).toContain("board/lot-l");
    expect(t.body()).toBe(`Carte Herdwise ${t.card.id.slice(0, 8)}`);
  });

  it("not shared, or shared in the code's repository: the request and the criteria, as before", async () => {
    for (const where of ["none", "code"] as const) {
      const t = await setup(where);
      expect(await prForCard(t.db, t.card, {}, t.gh)).toMatchObject({ ok: true });
      expect(t.body()).toBe(`${SECRET}\nmore\n\n## Acceptance criteria\n- [ ] ${CRITERION}`);
      expect((await runMergePlan(t.db, t.card, async () => [])).body).toBe(`${SECRET}\nmore`);
      expect(await apartRule(t.db, t.repo)).toBe("");
    }
  });

  it("the promotion PR lists titles, without the phase names", async () => {
    for (const where of ["apart", "code"] as const) {
      const t = await setup(where);
      const phase = t.db.createPhase({ repoPath: t.repo, name: "PHASE-NAME" });
      t.db.patchCard(t.card.id, { phaseId: phase.id });
      t.db.recordEvent(t.card.id, "card.merged", { base: "dev" });
      t.db.setRepoWorkBranch(t.repo, "dev");
      t.db.setRepoProtectedBranches(t.repo, ["main"]);
      await git(["push", "-q", "origin", "board/x:refs/heads/dev"], t.repo);
      expect(await promote(t.db, t.repo, "main", t.gh, runGit)).toMatchObject({ ok: true, state: "opened" });
      expect(t.body()).toContain("- The title");
      expect(t.body().includes("### PHASE-NAME")).toBe(where === "code");
      if (where === "apart") expect(t.body()).not.toContain("###");
    }
  });

  it("the agent is told not to quote a discussion", async () => {
    const t = await setup("apart");
    expect(await apartRule(t.db, t.repo)).toBe(`\n\n${APART_RULE}`);
  });
});

describe("/api/repos/plan-export", () => {
  const route = async (t: { db: BoardDb }, method: string, path: string, body?: unknown, pane?: string) =>
    (await handleBoardRoute(path.split("?")[0]!, new Request(`http://x${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}), headers: pane ? { [PANE_HEADER]: pane } : {} }), {
      db: t.db, engine: { current: () => null }, cfg: {}, audit: { record: () => {} }, session: "s", device: null, guard: () => null,
      json: (data: unknown, status = 200) => Response.json(data, { status }),
      text: (text: string, status: number) => new Response(text, { status }),
    } as never))!;
  const read = async (t: { db: BoardDb; repo: string }) => (await route(t, "GET", `/api/repos/plan-export?repo=${encodeURIComponent(t.repo)}`)).json();
  const turnOn = (t: { db: BoardDb; repo: string }, more = {}) => route(t, "POST", "/api/repos/plan-export", { path: t.repo, enabled: true, ...more });

  it("board apart: off, and on again only with an agreement when the code is public or unknown", async () => {
    for (const seen of ["public", "unknown"] as Visibility[]) {
      const t = await setup("apart");
      visibilityProbe.ask = async () => seen;
      expect(await read(t)).toEqual({ enabled: false, apart: true });
      const refused = await turnOn(t);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ ok: false, kind: seen });
      expect(t.db.planExportOf(t.repo)).toBeNull();
      expect((await turnOn(t, { acceptPublic: true })).status).toBe(200);
      expect(await read(t)).toEqual({ enabled: true, apart: true });
    }
  });

  it("board apart on private code: on without a question", async () => {
    const t = await setup("apart");
    visibilityProbe.ask = async () => "private";
    expect((await turnOn(t)).status).toBe(200);
  });

  it("not apart: on by default, GitHub never asked", async () => {
    visibilityProbe.ask = async () => {
      throw new Error("not asked");
    };
    for (const where of ["none", "code"] as const) {
      const t = await setup(where);
      expect(await read(t)).toEqual({ enabled: true, apart: false });
      expect((await turnOn(t)).status).toBe(200);
    }
  });
});
