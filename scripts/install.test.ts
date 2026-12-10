import { afterEach, describe, expect, it } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// scripts/install.sh run for real, with the prerequisites simulated by stubs first on the PATH.
const SCRIPT = join(import.meta.dir, "install.sh");
const tmps: string[] = [];
afterEach(() => { for (const d of tmps.splice(0)) rmSync(d, { recursive: true, force: true }); });

function world(stubs: string[]) {
  const home = mkdtempSync(join(tmpdir(), "install-"));
  tmps.push(home);
  const bin = join(home, "bin"), cfg = join(home, "cfg");
  mkdirSync(bin); mkdirSync(cfg);
  const calls = join(home, "calls");
  const stub = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  for (const s of stubs) {
    if (s === "herdr") stub("herdr", `echo "herdr $*" >> ${calls}
case "$1 $2" in
  "plugin list") [ -f ${home}/installed ] && echo "- herdr.herdwise (Herdwise) enabled [local:${home}/plugin]" ;;
  "plugin install") touch ${home}/installed ;;
  "plugin config-dir") echo ${cfg} ;;
  "plugin action") echo '{"result":{"log":{"log_id":"plugin-log-1"}}}' ;;
  "plugin log") if [ -f ${home}/failing ]; then echo '{"result":{"logs":[{"action_id":"x","log_id":"plugin-log-1","status":"failed","stderr":"boom"}]}}'
     else echo '{"result":{"logs":[{"action_id":"x","log_id":"plugin-log-1","status":"succeeded"}]}}'; fi ;;
esac`);
    else if (s === "tailscale-down") stub("tailscale", `echo "tailscale $*" >> ${calls}; exit 1`);
    else stub(s, `echo "${s} $*" >> ${calls}`);
  }
  const run = (...args: string[]) => {
    // /usr/bin:/bin for the plain tools; a real herdr/bun/tailscale there would defeat the simulation.
    const r = Bun.spawnSync(["/bin/sh", SCRIPT, ...args], { env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home }, stdin: "ignore" });
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString(), calls: existsSync(calls) ? readFileSync(calls, "utf8") : "" };
  };
  return { home, cfg, run };
}

describe("install.sh", () => {
  it("names a missing herdr and how to get it, installs nothing", () => {
    const w = world(["git", "bun"]);
    const r = w.run("--local");
    expect(r.code).toBe(1);
    expect(r.out).toContain("✗ herdr");
    expect(r.out).toContain("https://herdr.dev/docs/install");
    expect(r.calls).not.toContain("plugin install");
  });

  it("local trial: installs, runs setup, keeps the bridge off the tailnet, and is idempotent", () => {
    const w = world(["herdr", "git", "bun"]);
    writeFileSync(join(w.cfg, ".env"), "HERDWISE_PORT=8788\n");
    const first = w.run("--local", "--yes");
    expect(first.code).toBe(0);
    expect(first.calls).toContain("herdr plugin install --yes Xhelliom/herdwise");
    expect(first.calls).toContain("herdr plugin action invoke setup --plugin herdr.herdwise");
    expect(first.calls).toContain("herdr plugin action invoke start --plugin herdr.herdwise");
    expect(first.calls).toContain("herdr plugin action invoke open --plugin herdr.herdwise");
    expect(readFileSync(join(w.cfg, ".env"), "utf8")).toContain("HERDWISE_SKIP_SERVE=1");

    const second = w.run("--local", "--yes");
    expect(second.code).toBe(0);
    expect(second.out).toContain("already installed");
    expect(second.calls.match(/plugin install/g)?.length).toBe(1);
    expect(readFileSync(join(w.cfg, ".env"), "utf8").match(/HERDWISE_SKIP_SERVE=1/g)?.length).toBe(1);
  });

  it("--no-open starts without opening a browser", () => {
    const r = world(["herdr", "git", "bun"]).run("--local", "--yes", "--no-open");
    expect(r.code).toBe(0);
    expect(r.calls).toContain("invoke start");
    expect(r.calls).not.toContain("invoke open");
    expect(r.out).not.toContain("127.0.0.1:");
  });

  it("local trial on a fresh config dir creates the .env, before setup, without duplicating it", () => {
    const w = world(["herdr", "git", "bun"]);
    rmSync(w.cfg, { recursive: true });
    const first = w.run("--local", "--yes");
    expect(first.code).toBe(0);
    expect(readFileSync(join(w.cfg, ".env"), "utf8")).toContain("HERDWISE_SKIP_SERVE=1");
    expect(first.calls.indexOf("config-dir")).toBeLessThan(first.calls.indexOf("invoke setup"));
    w.run("--local", "--yes");
    expect(readFileSync(join(w.cfg, ".env"), "utf8").match(/HERDWISE_SKIP_SERVE=1/g)?.length).toBe(1);
  });

  it("without a terminal and without --yes, starts nothing and says how", () => {
    const w = world(["herdr", "git", "bun"]);
    writeFileSync(join(w.home, "installed"), "");
    const r = w.run("--local");
    expect(r.code).toBe(0);
    expect(r.calls).not.toContain("invoke start");
    expect(r.out).toContain("herdr plugin action invoke start --plugin herdr.herdwise");
  });

  it("a failed plugin action stops the install and prints its log", () => {
    const w = world(["herdr", "git", "bun"]);
    writeFileSync(join(w.home, "failing"), "");
    const r = w.run("--local", "--yes");
    expect(r.code).toBe(1);
    expect(r.out).toContain("action 'setup' failed");
    expect(r.out).toContain("boom");
    expect(r.calls).not.toContain("invoke start");
  });

  it("offers the herdr-app panel once, as a symlink, then reports it installed", () => {
    const w = world(["herdr", "git", "bun", "herdr-app"]);
    mkdirSync(join(w.home, "plugin", "herdr-app-mod"), { recursive: true });
    w.run("--local", "--yes");
    expect(existsSync(join(w.home, ".config/herdr-app/mods/herdwise"))).toBe(true);
    expect(w.run("--local", "--yes").out).toContain("panel already installed");
  });

  it("--tailnet without a connected Tailscale refuses", () => {
    const w = world(["herdr", "git", "bun", "tailscale-down"]);
    expect(w.run("--tailnet").code).toBe(1);
  });
});
