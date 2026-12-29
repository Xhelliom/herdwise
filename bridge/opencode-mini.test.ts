// Every OpenCode the board launches under herdr-core opens in `opencode mini`, with the repo's model as a
// flag; under herdr 0.9 nothing moves (the full interface and its opencode.json). The pane's id says which.
import { describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { handleBoardRoute } from "./board-routes.ts";
import { CALM_SETTINGS, launchAgent, startCard } from "./cards.ts";
import type { Config } from "./config.ts";
import { BoardDb } from "./db.ts";
import { MODEL_FILE_MARK } from "./model-file.ts";
import { CompositeMux } from "./mux/composite.ts";
import type { Mux } from "./mux/mux.ts";
import { liveNodeActions } from "./node.ts";
import { orchestratorModelArgs, startOrchestrator } from "./orchestrator.ts";
import { modelArgs } from "./templates.ts";

const HC = "t3";
const H09 = "w1:p1";
const SPEC = { provider: "local-2", model: "qwen38", effort: "low" };
const MINI = ["mini", "--model", "local-2/qwen38#low"];
const noWait = async () => {};

/** An engine whose new panes are `paneId`; `dir` holds the worktrees. */
function fake(paneId: string, dir = "/nowhere") {
  const starts: { kind: string; args?: string[] }[] = [];
  const made = { paneId, workspaceId: "w1", tabId: "w1:t1", workspaceLabel: "x" };
  const herdr = {
    createWorkspace: async (o: { cwd: string }) => ({ ...made, cwd: o.cwd }),
    createWorktree: async (o: { branch: string }) => ({ ...made, checkoutPath: join(dir, "card"), branch: o.branch, alreadyOpen: false }),
    getPane: async () => ({}),
    startAgent: async (o: { kind: string; args?: string[] }) => void starts.push(o),
    getAgent: async () => ({ interactive_ready: true, agent_status: "working" }),
    promptAgent: async () => true,
    sendPaneKeys: async () => {},
    closePane: async () => {},
  } as unknown as Mux;
  return { herdr, starts };
}

function repoDb() {
  const repo = mkdtempSync(join(tmpdir(), "mini-repo-"));
  mkdirSync(join(repo, ".git"));
  const db = new BoardDb(":memory:");
  db.setRepoModel(repo, "opencode", SPEC);
  return { db, repo };
}

const ours = JSON.stringify({ $comment: MODEL_FILE_MARK, model: "old/one" });

describe("OpenCode in mini, under herdr-core", () => {
  it("launchAgent: mini under hc, the full interface under herdr 0.9, other kinds untouched", async () => {
    const run = async (pane: string, kind: string, args?: string[]) => {
      const f = fake(pane);
      await launchAgent(f.herdr, pane, kind, "n", noWait, args);
      return f.starts[0]!.args;
    };
    expect(await run(HC, "opencode")).toEqual(["mini"]);
    expect(await run(HC, "opencode", ["--model", "a/b"])).toEqual(["mini", "--model", "a/b"]);
    expect(await run(H09, "opencode")).toBeUndefined();
    expect(await run(HC, "codex")).toBeUndefined();
    expect(await run(HC, "claude")).toEqual(["--settings", CALM_SETTINGS]);
  });

  it("modelArgs: provider/model#variant under hc only; mini refuses a model with no provider, so none is passed", () => {
    expect(modelArgs("opencode", null, undefined, SPEC, HC)).toEqual(MINI.slice(1));
    expect(modelArgs("opencode", null, undefined, { ...SPEC, effort: null }, HC)).toEqual(["--model", "local-2/qwen38"]);
    expect(modelArgs("opencode", null, undefined, { provider: null, model: "a/b", effort: null }, HC)).toEqual(["--model", "a/b"]);
    expect(modelArgs("opencode", null, undefined, null, HC)).toEqual([]);
    expect(modelArgs("opencode", null, undefined, { provider: null, model: "qwen38", effort: "low" }, HC)).toEqual([]);
    // A template's Claude alias means nothing to OpenCode: the repo's default stays. A full name wins.
    expect(modelArgs("opencode", "sonnet", undefined, SPEC, HC)).toEqual(MINI.slice(1));
    expect(modelArgs("opencode", "zai/glm", undefined, SPEC, HC)).toEqual(["--model", "zai/glm"]);
    expect(modelArgs("opencode", null, undefined, SPEC, H09)).toEqual([]);
    expect(modelArgs("opencode", null, undefined, SPEC)).toEqual([]);
    expect(modelArgs("claude", "sonnet", undefined, null, HC)).toEqual(["--model", "sonnet"]);
  });

  it("a card: the flag and no file under hc (the board's own is removed, the operator's kept); the file under 0.9", async () => {
    const start = async (pane: string, before?: string) => {
      const { db, repo } = repoDb();
      const dir = mkdtempSync(join(tmpdir(), "mini-wt-"));
      const file = join(dir, "opencode.json");
      if (before) writeFileSync(file, before);
      const f = fake(pane, dir);
      const card = db.createCard({ title: "t", repoPath: repo, agentKind: "opencode" });
      const res = await startCard(db, f.herdr, { boardAgentKind: "claude", boardBranchPrefix: "board/" } as Config, card.id, { sleep: noWait });
      expect(res.ok).toBe(true);
      return { args: f.starts[0]!.args, file: existsSync(file) ? readFileSync(file, "utf8") : null };
    };
    expect(await start(HC)).toEqual({ args: MINI, file: null });
    expect(await start(HC, ours)).toEqual({ args: MINI, file: null });
    expect(await start(HC, `{"model":"mine/own"}`)).toEqual({ args: MINI, file: `{"model":"mine/own"}` });
    const old = await start(H09);
    expect(old.args).toBeUndefined();
    expect(JSON.parse(old.file!)).toMatchObject({ $comment: MODEL_FILE_MARK, model: "local-2/qwen38#low" });
  });

  it("the orchestrator and « Nouvel agent »", async () => {
    const { db, repo } = repoDb();
    for (const [pane, want] of [[HC, MINI], [H09, undefined]] as const) {
      const o = fake(pane);
      await startOrchestrator({
        herdr: o.herdr,
        cfg: { boardAgentKind: "opencode" } as Config,
        snapshot: () => ({ agents: [], shellPanes: [], workspaces: [], tabs: [], bridge: "connected" }) as never,
        wait: noWait,
        modelArgs: (r, k, p) => orchestratorModelArgs(db, r, k, undefined, p),
      }, repo);
      expect(o.starts[0]!.args).toEqual(want as string[]);

      const n = fake(pane);
      const res = await handleBoardRoute("/api/project/open", new Request("http://x/api/project/open", { method: "POST", body: JSON.stringify({ repoPath: repo, open: "agent", agentKind: "opencode" }) }), ctxOf(db, n.herdr));
      expect(res!.status).toBe(200);
      expect(n.starts[0]!.args).toEqual(want as string[]);
    }
  });

  it("a peer's launch keeps the repo's model, now that no file carries it", async () => {
    const { db, repo } = repoDb();
    const f = fake(HC, mkdtempSync(join(tmpdir(), "mini-wt-")));
    const actions = liveNodeActions(() => f.herdr, async () => ({ ok: true, textDelivered: true }), undefined, (r, k) => db.repoModel(r, k));
    await actions.launch({ peer: "a", env: { name: "e", repoPath: repo, agent: "opencode" }, prompt: "go", branch: "b" });
    for (let i = 0; i < 50 && !f.starts.length; i++) await Bun.sleep(5);
    expect(f.starts[0]!.args).toEqual(MINI);
  });

  it("setting the model writes no file while launches go to hc", async () => {
    const git = (cwd: string, ...a: string[]) => expect(Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd }).exitCode).toBe(0);
    const engine = (hcUp: boolean) => new CompositeMux({ hc: { ping: async () => hcUp } as never, herdr09: {} as never }, hcUp ? "hc" : "herdr09");
    for (const hcUp of [true, false]) {
      const repo = mkdtempSync(join(tmpdir(), "mini-git-"));
      const dir = mkdtempSync(join(tmpdir(), "mini-wt-"));
      git(repo, "init", "-q");
      git(repo, "commit", "-q", "--allow-empty", "-m", "x");
      mkdirSync(join(dir, "wts"));
      git(repo, "worktree", "add", "-q", join(dir, "wts", "card"));
      const file = join(dir, "wts", "opencode.json");
      writeFileSync(file, ours);
      const res = await handleBoardRoute("/api/repos/model", new Request("http://x/api/repos/model", { method: "POST", body: JSON.stringify({ path: repo, kind: "opencode", ...SPEC }) }), ctxOf(new BoardDb(":memory:"), engine(hcUp)));
      expect(res!.status).toBe(200);
      expect(existsSync(file)).toBe(!hcUp);
    }
  });
});

function ctxOf(db: BoardDb, herdr: unknown) {
  return {
    db,
    herdr,
    engine: { current: () => ({ agents: [], shellPanes: [], workspaces: [], tabs: [], bridge: "connected" }) },
    copilot: {},
    cfg: { boardAgentKind: "claude" },
    audit: { record: () => {} },
    session: "default",
    guard: () => null,
    device: null,
    json: (data: unknown, status = 200) => new Response(JSON.stringify(data), { status }),
    text: (body: string, status: number) => new Response(body, { status }),
  } as never;
}
