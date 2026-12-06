import { describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { handleRollback, handleUpdate, parseInvoke, parseLogOutcome, previousRelease, type RollbackDeps } from "./rollback.ts";
import { beforeRename } from "./update.ts";

const URL_ = "http://127.0.0.1/api/update/rollback";
const tags = ["v1.256.0", "v1.255.0", "v1.254.3", "v1.257.0", "v1.0.0-rc", "latest"];

function deps(over: Partial<RollbackDeps> = {}): RollbackDeps & { invoked: number } {
  const d = {
    invoked: 0,
    fetchTags: async () => tags,
    configDir: mkdtempSync(join(tmpdir(), "rollback-")),
    invoke: async () => {
      d.invoked++;
      return null;
    },
    ...over,
  };
  return d;
}

describe("previousRelease", () => {
  it("is the newest release strictly older than the running one", () => {
    expect(previousRelease(tags, "1.256.0")).toBe("1.255.0");
    expect(previousRelease(tags, "1.254.3")).toBeNull();
  });
});

describe("beforeRename", () => {
  it("is semver, not a prefix: 0.398.2 refused, 0.399.0 and 1.0.0 allowed", () => {
    expect(beforeRename("0.398.2")).toBe(true);
    expect(beforeRename("0.9.0")).toBe(true);
    expect(beforeRename("0.399.0")).toBe(false);
    expect(beforeRename("1.0.0")).toBe(false);
  });
});

describe("handleRollback", () => {
  it("never back past the rename: a Collie Board release (0.x) is not offered, and refused", async () => {
    const d = { ...deps(), fetchTags: async () => ["v0.398.2", "v1.0.0"] };
    expect(await (await handleRollback(new Request(URL_), "1.0.0", d)).json()).toEqual({ previous: null });
    const res = await handleRollback(new Request(URL_, { method: "POST" }), "1.0.0", d);
    expect(res.status).toBe(409);
    expect(await res.text()).toContain("MIGRATED-FROM-COLLIE-BOARD.md");
  });

  it("GET names the previous release", async () => {
    const res = await handleRollback(new Request(URL_), "1.256.0", deps());
    expect(await res.json()).toEqual({ previous: "1.255.0" });
  });

  it("POST leaves the tag for the ctl and invokes the update action", async () => {
    const d = deps();
    const res = await handleRollback(new Request(URL_, { method: "POST" }), "1.256.0", d);
    expect(res.status).toBe(202);
    expect(d.invoked).toBe(1);
    expect(readFileSync(join(d.configDir, "update-target"), "utf8")).toBe("v1.255.0\n");
  });

  it("refuses an agent pane", async () => {
    const d = deps();
    const req = new Request(URL_, { method: "POST", headers: { "x-herdwise-pane": "w1:p1" } });
    expect((await handleRollback(req, "1.256.0", d)).status).toBe(403);
    expect(d.invoked).toBe(0);
  });

  it("has nothing to go back to below the oldest release", async () => {
    const d = deps();
    expect((await handleRollback(new Request(URL_, { method: "POST" }), "1.254.3", d)).status).toBe(409);
    expect(d.invoked).toBe(0);
  });

  it("removes the target when herdr refuses, so the next update is a plain one", async () => {
    const d = deps({ invoke: async () => "no server" });
    expect((await handleRollback(new Request(URL_, { method: "POST" }), "1.256.0", d)).status).toBe(502);
    expect(existsSync(join(d.configDir, "update-target"))).toBe(false);
  });
});

describe("handleUpdate", () => {
  const POST = () => new Request("http://127.0.0.1/api/update/apply", { method: "POST" });

  it("POST invokes the update action with no target, dropping one a rollback left behind", async () => {
    const d = deps();
    writeFileSync(join(d.configDir, "update-target"), "v0.1.0\n");
    const res = await handleUpdate(POST(), d);
    expect(res.status).toBe(202);
    expect(d.invoked).toBe(1);
    expect(existsSync(join(d.configDir, "update-target"))).toBe(false);
  });

  it("?main=1 leaves main's green sha as the target; a refused update takes it back", async () => {
    const sha = "a".repeat(40);
    const MAIN = () => new Request("http://127.0.0.1/api/update/apply?main=1", { method: "POST" });
    const d = deps();
    expect((await handleUpdate(MAIN(), d, sha)).status).toBe(202);
    expect(readFileSync(join(d.configDir, "update-target"), "utf8")).toBe(`${sha}\n`);
    const f = deps({ invoke: async () => "boom" });
    expect((await handleUpdate(MAIN(), f, sha)).status).toBe(502);
    expect(existsSync(join(f.configDir, "update-target"))).toBe(false);
    // no sha known → the plain update, no target
    const n = deps();
    await handleUpdate(MAIN(), n, null);
    expect(existsSync(join(n.configDir, "update-target"))).toBe(false);
  });

  it("refuses an agent pane even for ?main=1", async () => {
    const d = deps();
    const pane = new Request("http://127.0.0.1/api/update/apply?main=1", { method: "POST", headers: { "x-herdwise-pane": "w1:p1" } });
    expect((await handleUpdate(pane, d, "a".repeat(40))).status).toBe(403);
    expect(d.invoked).toBe(0);
  });

  it("is POST only, and refuses an agent pane", async () => {
    const d = deps();
    expect((await handleUpdate(new Request("http://127.0.0.1/api/update/apply"), d)).status).toBe(405);
    const pane = new Request("http://127.0.0.1/api/update/apply", { method: "POST", headers: { "x-herdwise-pane": "w1:p1" } });
    expect((await handleUpdate(pane, d)).status).toBe(403);
    expect(d.invoked).toBe(0);
  });

  it("answers a failed update with its reason, under a kind the page can tell from a proxy's 502", async () => {
    const res = await handleUpdate(POST(), deps({ invoke: async () => "fatal: Not possible to fast-forward" }));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "fatal: Not possible to fast-forward", kind: "update-failed" });
  });
});

describe("parseInvoke / parseLogOutcome", () => {
  it("reads the log id herdr gives, or the reason it refused", () => {
    expect(parseInvoke('{"result":{"log":{"log_id":"plugin-log-3","status":"running"}}}')).toEqual({ logId: "plugin-log-3" });
    expect(parseInvoke('{"error":{"code":"platform_unsupported","message":"not on windows"}}')).toEqual({
      error: "platform_unsupported: not on windows",
    });
    expect(parseInvoke("")).toEqual({ error: "no answer from herdr" });
  });

  it("says nothing while that log runs, and the output tail once it failed", () => {
    const list = (status: string) =>
      JSON.stringify({ result: { logs: [{ log_id: "other", status: "failed" }, { log_id: "l1", status, exit_code: 1, stdout: "updating…", stderr: "error: build failed" }] } });
    expect(parseLogOutcome(list("running"), "l1")).toBeNull();
    expect(parseLogOutcome(list("succeeded"), "l1")).toEqual({ error: null });
    expect(parseLogOutcome(list("failed"), "l1")).toEqual({ error: "updating…\nerror: build failed", output: "updating…\nerror: build failed" });
    expect(parseLogOutcome("not json", "l1")).toBeNull();
  });
});

describe("parseLogOutcome — long output", () => {
  it("keeps the END of the output, where the error is, not the start", () => {
    const stdout = Array.from({ length: 200 }, (_, i) => `line ${i}`).join("\n");
    const list = JSON.stringify({ result: { logs: [{ log_id: "l1", status: "failed", exit_code: 141, stdout, stderr: "error: check-version.sh a échoué (code 141)" }] } });
    const { error } = parseLogOutcome(list, "l1")!;
    expect(error).toContain("check-version.sh a échoué (code 141)");
    expect(error).toContain("line 199");
    expect(error).not.toContain("line 0\n");
  });
});
