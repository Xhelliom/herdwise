// herdr-core engine, read side. Fixtures are lines measured on hc 0.1.18 (HERDR_CORE_API.md, and a
// live probe on 2026-11-06), trimmed to the fields the engine reads. The transport is injected, so
// nothing here dials a socket.
import { describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DialHandlers, SockHandle } from "../dial.ts";
import { MuxUnsupported, type Mux } from "./mux.ts";
import { appSpaceId, decodeHcLine, Hc, hcAgent, hcFrame, hcKey, readHcFrames, hcSnapshot, hcStatus, nameAppTabs, shellLine, type HcTerminal } from "./hc.ts";
import { CALM_SETTINGS, launchAgent, promptAndConfirm } from "../cards.ts";
import type { Config } from "../config.ts";
import type { GitRunner } from "../git.ts";
import { readPane } from "../server.ts";
import { normalizePath } from "../paths.ts";

const shell: HcTerminal = {
  address: "t1",
  argv: ["/bin/zsh"],
  cwd: "/home/u",
  state: "live",
  name: null,
  foreground: { argv: ["/bin/zsh"], cwd: "/home/u", name: "zsh", pid: 34291 },
  status: null,
  turn: 0,
};
const claude: HcTerminal = {
  address: "t3",
  argv: ["claude"],
  cwd: "/wt",
  state: "live",
  name: "probe2",
  status: { app: "claude-code", kind: "permission", msg: "approve Bash: touch x.txt", state: "blocked" },
  turn: 2,
};
const finished: HcTerminal = { ...shell, address: "t12", state: "finished" };

describe("hc status mapping (OSC 7501 → ours)", () => {
  it("keeps the four states we share, flags error as needing the human, the rest unknown", () => {
    expect(["idle", "working", "blocked", "done"].map(hcStatus)).toEqual(["idle", "working", "blocked", "done"]);
    expect(hcStatus("error")).toBe("blocked");
    expect(hcStatus(undefined)).toBe("unknown");
    expect(hcStatus("weird")).toBe("unknown");
  });

  it("names the agent from the app that reports, never from argv", () => {
    expect(hcAgent(claude)).toBe("claude");
    expect(hcAgent(shell)).toBeNull();
    expect(hcAgent({ ...shell, status: { state: "idle", app: "codex" } })).toBe("codex");
  });

  it("snapshots live terminals into one synthetic space, pane id = terminal address", () => {
    const snap = hcSnapshot([shell, claude, finished]);
    expect(snap.workspaces.map((w) => w.workspace_id)).toEqual(["hc"]);
    expect(snap.tabs.map((t) => t.tab_id)).toEqual(["hc"]);
    expect(snap.panes.map((p) => [p.pane_id, p.agent, p.agent_status, p.label])).toEqual([
      ["t1", null, "unknown", null],
      ["t3", "claude", "blocked", "probe2"],
    ]);
    expect(snap.panes[0]!.foreground_cwd).toBe("/home/u");
    expect(snap.workspaces[0]!.pane_count).toBe(2);
  });
});

describe("hc children_of → subagents", () => {
  it("names a terminal's live children (label, else name, else address) on the parent pane only", () => {
    const kid = (address: string, extra: Partial<HcTerminal>): HcTerminal => ({ ...shell, address, parent: "t3", ...extra });
    const snap = hcSnapshot([
      shell,
      claude,
      kid("t20", { labels: { "collie.name": "Relecture" } }),
      kid("t21", { name: "worker" }),
      kid("t22", {}),
      kid("t23", { state: "finished", name: "gone" }),
    ]);
    expect(snap.panes.find((p) => p.pane_id === "t3")!.children).toEqual(["Relecture", "worker", "t22"]);
    expect(snap.panes.find((p) => p.pane_id === "t1")!.children).toBeUndefined();
  });
});

describe("hc framed mode", () => {
  it("frames round-trip, a cut frame waits for its bytes", () => {
    const a = hcFrame(0, 0, new TextEncoder().encode("{}"));
    const b = hcFrame(3, 6, new TextEncoder().encode("!"));
    expect([...a.subarray(0, 9)]).toEqual([0, 0, 0, 0, 0, 2, 0, 0, 0]);
    const both = new Uint8Array([...a, ...b]);
    const cut = readHcFrames(both.subarray(0, both.length - 1));
    expect(cut.frames.map((f) => [f.channel, f.kind, new TextDecoder().decode(f.payload)])).toEqual([[0, 0, "{}"]]);
    expect(cut.rest.length).toBe(9);
    const whole = readHcFrames(both);
    expect(whole.frames.map((f) => [f.channel, f.kind, new TextDecoder().decode(f.payload)])).toEqual([[0, 0, "{}"], [3, 6, "!"]]);
    expect(whole.rest.length).toBe(0);
  });
});

describe("hc JSON-RPC lines", () => {
  it("decodes a reply, an error, an event and a heartbeat", () => {
    expect(decodeHcLine('{"id":10,"jsonrpc":"2.0","result":{"hidden_finished":0,"terminals":[]}}')).toEqual({
      kind: "reply",
      id: 10,
      result: { hidden_finished: 0, terminals: [] },
    });
    expect(
      decodeHcLine('{"error":{"code":-32000,"data":{"hint":"see `hc ls --all`","kind":"not_found"},"message":"no terminal \\"nope\\""},"id":12,"jsonrpc":"2.0"}'),
    ).toEqual({ kind: "error", id: 12, message: 'not_found: no terminal "nope"' });
    expect(
      decodeHcLine('{"jsonrpc":"2.0","method":"event","params":{"data":{"exit_code":0,"reason":"exited","signal":null},"seq":6,"terminal":"t13","type":"finished"}}'),
    ).toEqual({ kind: "event", type: "finished", data: { exit_code: 0, reason: "exited", signal: null } });
    expect(decodeHcLine('{"jsonrpc":"2.0","method":"heartbeat","params":{}}')).toEqual({ kind: "notice", method: "heartbeat" });
  });

  it("throws on a protocol violation", () => {
    expect(() => decodeHcLine("not json")).toThrow(/bad line/);
    expect(() => decodeHcLine('{"jsonrpc":"2.0"}')).toThrow(/unexpected line/);
  });
});

/** A fake core: answers each written request from `answer`, in chunks the way a socket would. */
function fakeDial(answer: (req: { id: number; method: string; params: Record<string, unknown> }) => string[]) {
  const written: Array<{ method: string; params: Record<string, unknown> }> = [];
  const dial = (h: DialHandlers): Promise<SockHandle> => {
    const s: SockHandle = {
      write(data) {
        const req = JSON.parse(data as string) as { id: number; method: string; params: Record<string, unknown> };
        written.push(req);
        queueMicrotask(() => {
          for (const line of answer(req)) h.data?.(s, new TextEncoder().encode(line.replaceAll("$ID", String(req.id)) + "\n"));
        });
      },
      flush() {},
      end() {
        queueMicrotask(() => h.close?.(s));
      },
    };
    queueMicrotask(() => h.open?.(s));
    return Promise.resolve(s);
  };
  return { dial, written };
}

describe("Hc engine over an injected transport", () => {
  it("reads the herd with terminal.list and maps it", async () => {
    const { dial, written } = fakeDial(() => [`{"id":$ID,"jsonrpc":"2.0","result":{"terminals":${JSON.stringify([claude])}}}`]);
    const snap = await new Hc("/unused", "auto", dial).sessionSnapshot();
    expect(written[0]!.method).toBe("terminal.list");
    expect(snap.panes[0]!.agent_status).toBe("blocked");
  });

  it("reads output: visible = screen alone, truncated = not complete", async () => {
    const { dial, written } = fakeDial(() => ['{"id":$ID,"jsonrpc":"2.0","result":{"complete":false,"how":"history","text":"bonjour"}}']);
    const hc = new Hc("/unused", "auto", dial);
    expect(await hc.readPane("t3", "recent", 200)).toEqual({ pane_id: "t3", text: "bonjour", truncated: true, revision: 0 });
    await hc.readPane("t3", "visible", 200);
    expect(written.map((w) => w.params.lines)).toEqual([200, 0]);
  });

  // The history above the screen can take seconds while the screen answers at once (measured, hc 0.1.23).
  /** A core whose history reads answer only when the test says so; the screen always answers. */
  function slowHistory() {
    let screen = ["l3", "l4", "l5"];
    const held: Array<() => void> = [];
    const reads: number[] = [];
    const dial = (h: DialHandlers): Promise<SockHandle> => {
      const s: SockHandle = {
        write(data) {
          const { id, params } = JSON.parse(data as string) as { id: number; params: { lines: number } };
          reads.push(params.lines);
          const text = (params.lines ? ["l1", "l2", ...screen] : screen).join("\n");
          const reply = () => h.data?.(s, new TextEncoder().encode(JSON.stringify({ jsonrpc: "2.0", id, result: { complete: true, text } }) + "\n"));
          if (params.lines) held.push(reply);
          else queueMicrotask(reply);
        },
        flush() {},
        end() {},
      };
      queueMicrotask(() => h.open?.(s));
      return Promise.resolve(s);
    };
    return { hc: new Hc("/unused", "auto", dial), reads, held, show: (l: string[]) => (screen = l) };
  }

  it("a history that does not answer: the pane route serves the screen alone, under a second, no 502", async () => {
    const { hc } = slowHistory();
    const t0 = performance.now();
    const url = new URL("http://x/api/pane/t3?lines=600");
    const res = await readPane(hc, { readLines: 200 } as Config, "t3", url, new Request(url));
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ text: "l3\nl4\nl5", truncated: true });
  });

  it("ten reads of a slow terminal start one history read, whatever their depth", async () => {
    const { hc, reads } = slowHistory();
    for (let i = 0; i < 10; i++) expect((await hc.readPane("t3", "recent", i % 2 ? 40 : 600)).text).toBe("l3\nl4\nl5");
    expect(reads.filter((n) => n > 0)).toEqual([600]);
    const { hc: hc2, reads: reads2 } = slowHistory();
    await Promise.all(Array.from({ length: 10 }, (_, i) => hc2.readPane("t3", "recent", i % 2 ? 40 : 600)));
    expect(reads2.filter((n) => n > 0)).toEqual([600]);
  });

  it("the late history serves the next slow reads, above the screen of now — never once the output has moved on", async () => {
    const { hc, held, show } = slowHistory();
    await hc.readPane("t3", "recent", 600);
    held.shift()!();
    await Bun.sleep(0);
    expect((await hc.readPane("t3", "recent", 600)).text).toBe("l1\nl2\nl3\nl4\nl5");
    show(["l6", "l7", "l8"]);
    expect((await hc.readPane("t3", "recent", 600)).text).toBe("l6\nl7\nl8");
  });

  it("concurrent reads of a fast terminal each get the depth they asked for", async () => {
    const { dial, written } = fakeDial((r) => [`{"id":$ID,"jsonrpc":"2.0","result":{"complete":true,"text":"${r.params.lines}"}}`]);
    const hc = new Hc("/unused", "auto", dial);
    const texts = await Promise.all([600, 200, 600].map((n) => hc.readPane("t3", "recent", n).then((r) => r.text)));
    expect(texts).toEqual(["600", "200", "600"]);
    expect(written.some((w) => w.params.lines === 0)).toBe(false);
  });

  it("rejects with hc's own error, and ping says false on it", async () => {
    const { dial } = fakeDial(() => ['{"error":{"code":-32000,"data":{"kind":"not_found"},"message":"no terminal"},"id":$ID,"jsonrpc":"2.0"}']);
    const hc = new Hc("/unused", "auto", dial);
    await expect(hc.getPane("nope")).rejects.toThrow("hc terminal.get: not_found: no terminal");
    expect(await hc.ping()).toBe(false);
  });

  it("subscribes: the snapshot reply is the ack, events poke, heartbeats do not", async () => {
    const { dial } = fakeDial(() => [
      '{"id":$ID,"jsonrpc":"2.0","result":{"channel":null,"seq":3,"terminals":[]}}',
      '{"jsonrpc":"2.0","method":"event","params":{"data":{"app":"claude-code","state":"working"},"seq":4,"terminal":"t3","type":"status"}}',
      '{"jsonrpc":"2.0","method":"event","params":{"seq":5,"type":"heartbeat"}}',
    ]);
    const seen: string[] = [];
    let down = "";
    const sub = new Hc("/unused", "auto", dial).subscribeEvents({
      subscriptions: [{ type: "pane.created" }],
      onUp: () => seen.push("up"),
      onEvent: (e) => seen.push(e),
      onDown: (r) => (down = r),
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(seen).toEqual(["up", "status"]);
    sub.close();
    expect(down).toBe("closed");
  });
});

// ── Writes (phase 3). Replies are hc 0.1.18's, measured (HERDR_CORE_API.md §2). ──

const reply = (result: unknown) => [`{"id":$ID,"jsonrpc":"2.0","result":${JSON.stringify(result)}}`];
const noWait = async () => {};
/** Claude's trust dialog: live, nothing reported yet (§2c). */
const trustScreen: HcTerminal = { address: "t5", argv: ["/bin/zsh"], cwd: "/wt", state: "live", status: null, turn: 0 };
const claudeIdle: HcTerminal = { ...trustScreen, status: { app: "claude-code", state: "idle" } };

describe("hc writes", () => {
  it("speaks hc's key names and quotes an argv for the shell", () => {
    expect(["Enter", "Escape", "shift+tab", "Up", "ctrl+c"].map(hcKey)).toEqual(["enter", "esc", "shift+tab", "up", "ctrl+c"]);
    expect(shellLine(["claude", "--model", "opus 4", "it's"])).toBe(`claude --model 'opus 4' 'it'\\''s'`);
  });

  it("still refuses what hc has no equivalent for, without touching the socket", async () => {
    const { dial, written } = fakeDial(() => []);
    const hc: Mux = new Hc("/unused", "auto", dial);
    for (const w of [hc.sendPaneText("t3", "hi"), hc.renameTab("hc", "x"), hc.closeTab("hc"), hc.createTab("hc")]) {
      await expect(w).rejects.toBeInstanceOf(MuxUnsupported);
    }
    expect(written).toEqual([]);
    // integrate.ts falls back to `git worktree remove` on exactly these words.
    await expect(hc.removeWorktree({ workspaceId: "hc" })).rejects.toThrow("workspace_not_found");
  });

  it("creates a worktree with git, then runs a labelled shell in it: the pane", async () => {
    const gitCalls: string[][] = [];
    const git: GitRunner = async (args) => (gitCalls.push(args), { ok: args[0] === "worktree", stdout: "", stderr: "" });
    const { dial, written } = fakeDial(() => reply({ address: "t7", argv: ["/bin/zsh"], cwd: "/x" }));
    const wt = await new Hc("/unused", "auto", dial, 5000, git).createWorktree({ cwd: "/src/collie-board", branch: "board/x", base: "main", label: "Carte" });
    expect(gitCalls.at(-1)).toEqual(["worktree", "add", "-b", "board/x", "--", wt.checkoutPath, "main"]);
    expect(wt.checkoutPath).toMatch(/\.herdr[\\/]worktrees[\\/]collie-board[\\/]board-x$/); // joined on the host: either separator
    expect(wt).toMatchObject({ paneId: "t7", workspaceId: "hc", alreadyOpen: false });
    expect(written).toEqual([
      { method: "terminal.run", params: { cwd: wt.checkoutPath, labels: { "collie.cwd": wt.checkoutPath, "collie.name": "Carte" }, env: { CLAUDE_CODE_FORCE_SESSION_PERSISTENCE: "1" }, no_parent: true } },
    ].map((w) => expect.objectContaining(w)));
  });

  it("files a board pane in herdr-app's « Herdwise » space, one tab per card — and names it once adopted", async () => {
    const doc = { spaces: [{ id: "mine", name: "", tabs: [{ id: "collie-c1", name: "" }] }, { id: "collie-board", name: "", tabs: [{ id: "collie-c1", name: "" }, { id: "collie-c2", name: "à moi" }] }] };
    const { dial, written } = fakeDial((req) => {
      if (req.method === "terminal.list") return reply({ terminals: [{ ...shell, labels: { "herdr.tab": "collie-c1", "collie.tab": "collie-board · Carte" } }] });
      if (req.method === "doc.get") return reply({ value: doc, version: 4 });
      return reply({ address: "t7" });
    });
    const hc = new Hc("/unused", "auto", dial, 5000, undefined, async () => {});
    await hc.createTab("hc", { cwd: "/wt", label: "Carte", show: { tab: "c1", title: "collie-board · Carte" } });
    expect((written[0]!.params as { labels: unknown }).labels).toEqual({
      "collie.cwd": "/wt",
      "collie.name": "Carte",
      "herdr.space": "collie-board",
      "collie.space": "Herdwise",
      "herdr.tab": "collie-c1",
      "collie.tab": "collie-board · Carte",
    });
    await new Promise((r) => setTimeout(r, 20)); // the naming runs behind the launch
    const set = written.find((w) => w.method === "doc.set")!.params as { version: number; value: typeof doc };
    expect(set.version).toBe(4); // compare-and-set against the app's own writes
    expect(set.value.spaces[1]).toMatchObject({ name: "Herdwise", tabs: [{ name: "collie-board · Carte" }, { name: "à moi" }] });
    expect(set.value.spaces[0]).toEqual(doc.spaces[0]!); // the operator's own space is not ours to name
  });

  it("a typed space gets its own id and name; « Herdwise » or nothing is the board's", () => {
    expect(appSpaceId("Revue de code")).toBe("collie-revue-de-code");
    expect(appSpaceId("Équipe")).toBe("collie-equipe");
    expect(appSpaceId(" collie board ")).toBe("collie-board");
    expect(appSpaceId(undefined)).toBe("collie-board");
    expect(appSpaceId("!!")).toBeNull();
    const doc = { spaces: [{ id: "collie-revue", name: "", tabs: [{ id: "collie-c1", name: "" }] }] };
    expect(nameAppTabs(doc, new Map([["collie-c1", "app · terminal"]]), "collie-revue", "Revue")).toEqual({ changed: true, pending: false });
    expect(doc.spaces[0]).toMatchObject({ name: "Revue", tabs: [{ name: "app · terminal" }] });
  });

  it("renames the space still under the former default, never one the operator named", () => {
    const old = { spaces: [{ id: "collie-board", name: "Collie Board", tabs: [] }] };
    expect(nameAppTabs(old, new Map()).changed).toBe(true);
    expect(old.spaces[0]!.name).toBe("Herdwise");
    const mine = { spaces: [{ id: "collie-board", name: "Mes agents", tabs: [] }] };
    expect(nameAppTabs(mine, new Map()).changed).toBe(false);
    expect(mine.spaces[0]!.name).toBe("Mes agents");
  });

  it("names nothing ahead of the app: a tab it has not adopted yet stays pending", () => {
    const doc = { spaces: [{ id: "collie-board", name: "Herdwise", tabs: [] }] };
    expect(nameAppTabs(doc, new Map([["collie-c1", "x"]]))).toEqual({ changed: false, pending: true });
    expect(nameAppTabs(null, new Map())).toEqual({ changed: false, pending: false });
  });

  it("an operator's shell carries no herdr-app label", async () => {
    const { dial, written } = fakeDial(() => reply({ address: "t7" }));
    await new Hc("/unused", "auto", dial).createWorkspace({ cwd: "/home/me", label: "à moi" });
    expect((written[0]!.params as { labels: unknown }).labels).toEqual({ "collie.cwd": "/home/me", "collie.name": "à moi" });
    expect(written).toHaveLength(1);
  });

  it("lists the board's own terminals, finished ones included", async () => {
    const mine = { ...shell, address: "t2", state: "finished", labels: { "collie.cwd": "/x", "herdr.tab": "collie-lead" } };
    const { dial, written } = fakeDial(() => reply({ terminals: [shell, mine] }));
    expect(await new Hc("/unused", "auto", dial).ownTerminals()).toEqual([{ paneId: "t2", state: "finished", tab: "collie-lead" }]);
    expect(written[0]!.params).toEqual({ all: true });
  });

  it("reopens a worktree on the live shell already in it, found by its label", async () => {
    const git: GitRunner = async () => ({ ok: true, stdout: "worktree /wt\nbranch refs/heads/board/x\n", stderr: "" });
    const { dial, written } = fakeDial(() => reply({ terminals: [claudeIdle] }));
    const wt = await new Hc("/unused", "auto", dial, 5000, git).openWorktree({ cwd: "/src", branch: "board/x" });
    // The checkout as `git worktree list` parses it: herdr's spelling on win32 (`C:\wt`).
    expect(wt).toMatchObject({ checkoutPath: normalizePath("/wt"), paneId: "t5", alreadyOpen: true });
    expect(written.map((w) => [w.method, w.params])).toEqual([["terminal.list", { labels: { "collie.cwd": normalizePath("/wt") } }]]);
  });

  it("closes a pane: kill (refused when it already exited), then rm", async () => {
    const { dial, written } = fakeDial((req) =>
      req.method === "terminal.kill" ? ['{"error":{"code":-32000,"data":{"kind":"finished"},"message":"t5 finished"},"id":$ID,"jsonrpc":"2.0"}'] : reply({}),
    );
    await new Hc("/unused", "auto", dial).closePane("t5");
    expect(written.map((w) => w.method)).toEqual(["terminal.kill", "terminal.rm"]);
  });
});

/** A core whose terminal t5 answers `get` from `states` in turn (the last one repeats). */
function core(states: HcTerminal[], send: Record<string, unknown>) {
  let gets = 0;
  return fakeDial((req) => {
    if (req.method === "terminal.get") return reply(states[Math.min(gets++, states.length - 1)]);
    if (req.method === "terminal.send") return reply(send);
    return reply({ status: "idle", turn: 0 });
  });
}

describe("launchAgent / promptAndConfirm on hc", () => {
  it("launches Claude with its animations off, for that session only; a caller's own --settings is kept", async () => {
    const { dial, written } = core([claudeIdle], { started: null, status: null, turn: 0 });
    const hc = new Hc("/unused", "auto", dial);
    await launchAgent(hc, "t5", "claude", "x", noWait);
    await launchAgent(hc, "t5", "claude", "x", noWait, ["--settings", "/s.json"]);
    await launchAgent(hc, "t5", "codex", "x", noWait);
    const lines = written.filter((w) => w.method === "terminal.send").map((w) => w.params.text);
    expect(lines).toEqual([shellLine(["claude", "--settings", CALM_SETTINGS]), "claude --settings /s.json", "codex"]);
    expect(JSON.parse(readFileSync(CALM_SETTINGS, "utf8"))).toEqual({ prefersReducedMotion: true });
  });

  it("launches by typing the agent into the shell, and waits for it to report itself", async () => {
    const { dial, written } = core([trustScreen, claudeIdle], { started: null, status: null, turn: 0 });
    await launchAgent(new Hc("/unused", "auto", dial), "t5", "claude", "x", noWait, ["--model", "opus"]);
    expect(written[0]).toMatchObject({ method: "terminal.send", params: { terminal: "t5", text: shellLine(["claude", "--model", "opus", "--settings", CALM_SETTINGS]) } });
    expect(written.filter((w) => w.method === "terminal.get")).toHaveLength(2);
  });

  it("never presses Enter on a trust dialog: the launch fails instead", async () => {
    const { dial, written } = core([trustScreen], { started: null, status: null, turn: 0 });
    await expect(launchAgent(new Hc("/unused", "auto", dial), "t5", "claude", "x", noWait)).rejects.toThrow(/did not become ready/);
    const hcp = new Hc("/unused", "auto", dial);
    await promptAndConfirm(hcp, "t5", "dis juste OK", noWait, { firstAfterLaunch: true });
    expect(written.some((w) => w.method === "terminal.keys")).toBe(false);
  });

  it("send said started: done, one send, nothing else", async () => {
    const { dial, written } = core([claudeIdle], { started: true, status: "idle", turn: 0 });
    await promptAndConfirm(new Hc("/unused", "auto", dial), "t5", "Réponds juste: PRET", noWait, { firstAfterLaunch: true });
    expect(written.map((w) => w.method)).toEqual(["terminal.get", "terminal.send"]);
  });

  it("send said null in front of an idle agent: one Enter submits the draft (§2b), never a resend", async () => {
    const working: HcTerminal = { ...claudeIdle, status: { app: "claude-code", state: "working" } };
    const { dial, written } = core([claudeIdle, claudeIdle, working], { started: null, status: null, turn: 0 });
    await promptAndConfirm(new Hc("/unused", "auto", dial), "t5", "Réponds juste: R5", noWait, { firstAfterLaunch: true });
    expect(written.map((w) => w.method)).toEqual(["terminal.get", "terminal.send", "terminal.get", "terminal.keys", "terminal.get"]);
    expect(written[3]!.params.keys).toEqual(["enter"]);
  });

  it("a turn of a few seconds already done: taken, no Enter, no resend, no warning", async () => {
    const done: HcTerminal = { ...claudeIdle, status: { app: "claude-code", state: "done" }, turn: 4 };
    const { dial, written } = core([{ ...claudeIdle, turn: 3 }, done], { started: false, status: "done", turn: 4 });
    expect(await promptAndConfirm(new Hc("/unused", "auto", dial), "t5", "lis le prompt", noWait)).toBe(true);
    expect(written.map((w) => w.method)).toEqual(["terminal.get", "terminal.send", "terminal.get"]);
  });

  it("same turn and idle after the send: still \"did not take\"", async () => {
    const idle3: HcTerminal = { ...claudeIdle, turn: 3 };
    const { dial } = core([idle3], { started: false, status: "idle", turn: 3 });
    expect(await promptAndConfirm(new Hc("/unused", "auto", dial), "t5", "lis le prompt", noWait)).toBe(false);
  });

  it("an animated welcome screen: « still starting » typed nothing, so the send is tried again", async () => {
    const starting = '{"error":{"code":-32000,"data":{"hint":"nothing was typed; check hc read t5, then retry","kind":"unavailable"},"message":"t5 is still starting: its output has not settled"},"id":$ID,"jsonrpc":"2.0"}';
    let sends = 0;
    const { dial } = fakeDial((req) => (req.method === "terminal.get" ? reply(claudeIdle) : ++sends < 3 ? [starting] : reply({ started: true, status: "idle", turn: 0 })));
    expect(await promptAndConfirm(new Hc("/unused", "auto", dial), "t5", "la consigne", noWait)).toBe(true);
    expect(sends).toBe(3);
  });

  it("a blocked agent: hc refuses the send, and that is the caller's error", async () => {
    const { dial } = fakeDial(() => ['{"error":{"code":-32000,"data":{"kind":"blocked","hint":"typing would answer its dialog"},"message":"t3 is blocked"},"id":$ID,"jsonrpc":"2.0"}']);
    await expect(promptAndConfirm(new Hc("/unused", "auto", dial), "t3", "bleu", noWait)).rejects.toThrow("blocked: t3 is blocked");
  });
});

describe("hc conversation ids (Claude Code's per-process session files)", () => {
  it("gives two Claude terminals in one directory each their own id, and none when the file is silent", async () => {
    const dir = mkdtempSync(join(tmpdir(), "claude-sessions-"));
    const [a, b] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
    writeFileSync(join(dir, "101.json"), JSON.stringify({ sessionId: a }));
    writeFileSync(join(dir, "102.json"), JSON.stringify({ sessionId: b }));
    const term = (address: string, pid: number): HcTerminal => ({ ...claude, address, foreground: { pid, name: "claude", argv: ["claude"], cwd: "/wt" } });
    const reply = JSON.stringify({ result: { terminals: [term("t1", 101), term("t2", 102), term("t3", 103)] } });
    const { dial } = fakeDial(() => [reply.replace("{", '{"id":$ID,"jsonrpc":"2.0",')]);
    const hc = new Hc("/unused", "auto", dial, undefined, undefined, undefined, dir);
    expect((await hc.sessionSnapshot()).panes.map((p) => p.agent_session?.value)).toEqual([a, b, undefined]);
    // `/clear` rewrites the file: the next snapshot follows.
    writeFileSync(join(dir, "101.json"), JSON.stringify({ sessionId: b }));
    expect((await hc.sessionSnapshot()).panes[0]!.agent_session?.value).toBe(b);
  });
});

describe("a forced reply never answers an authorisation", () => {
  const blocked = (kind: string, app = "opencode"): HcTerminal => ({ ...claudeIdle, status: { app, state: "blocked", kind } });
  const forced = async (t: HcTerminal, screen: string) => {
    const { dial, written } = fakeDial((req) => {
      if (req.method === "terminal.get") return reply(t);
      if (req.method === "terminal.read") return reply({ text: screen, complete: true });
      return reply({});
    });
    const error = await new Hc("/unused", "auto", dial).sendPaneLine("t5", "non", true).then(() => null, (e: Error) => e.message);
    return { error, sent: written.filter((w) => w.method === "terminal.send") };
  };
  const ASKING = "△ Permission required\n$ touch ran.txt\n Allow once   Always allow   Reject";

  it("refuses and types nothing, whatever the screen quotes", async () => {
    for (const screen of [ASKING, `$ echo '△ Reject permission'\n${ASKING}`]) {
      const { error, sent } = await forced(blocked("permission"), screen);
      expect(error).toContain("waiting for a permission");
      expect(sent).toEqual([]);
    }
  });

  it("a question still takes a free answer, Claude's and OpenCode's", async () => {
    for (const app of ["claude-code", "opencode"]) {
      expect((await forced(blocked("question", app), "")).sent).toHaveLength(1);
    }
  });

  it("the reason asked after a refusal (OpenCode mini, still `permission`) goes through", async () => {
    const { error, sent } = await forced(blocked("permission"), "△ Reject permission\n Tell OpenCode what to do differently");
    expect(error).toBeNull();
    expect(sent).toHaveLength(1);
  });
});

// Screens read off real 1.19.6, 2.2.7 and 2.6.7 under hc 0.1.23.
describe("an OpenCode too old for Herdwise", () => {
  const mute = (name: string): HcTerminal => ({ ...claude, status: null, foreground: { pid: -1, name, argv: [name], cwd: "/w" } });
  const banner = (v: string) => `\n▪ oc mini v${v} · /w\n\n┃ Ask anything, / for commands, @ for context…\n`;
  const fail = async (t: HcTerminal, text: string, kind = "opencode") => {
    const { dial } = fakeDial((req) => reply(req.method === "terminal.get" ? t : req.method === "terminal.read" ? { complete: true, text } : {}));
    const hc = new Hc("/unused", "auto", dial);
    return (await launchAgent(hc, "t5", kind, "x", noWait).then(() => new Error("started"), (e: Error) => e)).message;
  };

  it("says so, with the gesture, when the screen shows a version that never reports its state", async () => {
    expect(await fail(mute("opencode"), banner("2.0.12"))).toMatch(/^This version of OpenCode is too old for Herdwise: update it/);
  });

  it("says so for 1.x, which takes `mini` for a directory (the path wrapped by the screen)", async () => {
    expect(await fail(mute("bash"), "$ opencode mini\nError: Failed to change directory to /home/u/w/mi\nni\nbash-5.3$ ")).toMatch(/too old/);
  });

  it("stays neutral on any other failure", async () => {
    for (const [t, text, kind] of [
      [mute("opencode"), "Background service failed to start", "opencode"],
      [mute("opencode"), banner("2.6.7"), "opencode"],
      [mute("opencode"), banner("2.10.0"), "opencode"],
      [mute("bash"), banner("2.0.12"), "opencode"], // it left: something else went wrong
      [mute("bash"), "Error: Failed to change directory to /gone", "opencode"],
      [mute("opencode"), banner("2.0.12"), "claude"],
    ] as const) {
      expect(await fail(t, text, kind)).toBe("agent did not become ready within 60s");
    }
  });
});
