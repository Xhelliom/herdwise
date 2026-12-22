import { describe, expect, it } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { migrate, NOTE } from "./migrate-herdwise.ts";
import { canSymlink } from "./test-env.ts";

// A dry run on a throwaway home: the real files move, every command is only recorded.
function oldInstall() {
  const home = mkdtempSync(join(tmpdir(), "herdwise-migrate-"));
  const cfg = join(home, ".config", "herdr", "plugins", "config");
  mkdirSync(join(cfg, "herdr.collie-board"), { recursive: true });
  writeFileSync(join(cfg, "herdr.collie-board", ".env"), "COLLIE_BOARD_PORT=9000\n");
  mkdirSync(join(cfg, "herdr.herdwise")); // Herdr makes it as soon as it is asked for it
  mkdirSync(join(home, ".local", "state", "collie-board", "deliverables"), { recursive: true });
  writeFileSync(join(home, ".local", "state", "collie-board", "board.db"), "cards");
  mkdirSync(join(home, ".config", "systemd", "user"), { recursive: true });
  writeFileSync(join(home, ".config", "systemd", "user", "collie-board.service"), "[Unit]\n");
  mkdirSync(join(home, ".claude", "skills"), { recursive: true });
  symlinkSync("/old/checkout/skills/collie-board", join(home, ".claude", "skills", "collie-board"));
  const calls: string[] = [];
  const lines: string[] = [];
  const deps = { home, platform: "linux" as const, env: {}, root: "/checkout", managed: false, run: (a: string[]) => (calls.push(a.join(" ")), 0), log: (l: string) => lines.push(l) };
  return { home, cfg, calls, lines, deps };
}

describe.skipIf(!canSymlink)("migrate (Collie Board → Herdwise)", () => {
  it("moves the .env and the cards to the new names, a link at each old path, and swaps unit and registration", () => {
    const { home, cfg, calls, deps } = oldInstall();
    migrate(deps);
    expect(readFileSync(join(cfg, "herdr.herdwise", ".env"), "utf8")).toBe("COLLIE_BOARD_PORT=9000\n");
    expect(lstatSync(join(cfg, "herdr.collie-board")).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(cfg, "herdr.collie-board", ".env"), "utf8")).toContain("9000"); // the old path still leads here
    expect(readFileSync(join(home, ".local", "state", "herdwise", "board.db"), "utf8")).toBe("cards");
    expect(existsSync(join(home, ".local", "state", "herdwise", "deliverables"))).toBe(true);
    expect(lstatSync(join(home, ".local", "state", "collie-board")).isSymbolicLink()).toBe(true);
    expect(existsSync(join(home, ".config", "systemd", "user", "collie-board.service"))).toBe(false);
    // The old unit goes last, once everything moved; the new id is linked only after the old one is gone.
    expect(calls).toEqual([
      "systemctl --user disable --now collie-board",
      "herdr plugin unlink herdr.collie-board",
      "herdr plugin link /checkout",
      "bash /checkout/scripts/install-skill.sh",
      "systemctl --user daemon-reload",
    ]);
    expect(readFileSync(join(cfg, "herdr.herdwise", NOTE), "utf8")).toContain("## Going back");
  });

  it("is idempotent: a second run touches nothing", () => {
    const { calls, lines, deps } = oldInstall();
    migrate(deps);
    calls.length = 0;
    migrate(deps);
    expect(calls).toEqual([]);
    expect(lines.filter((l) => l.startsWith("herdwise: migrating"))).toHaveLength(1);
  });

  it("never overwrites: a file both dirs hold stays at the old path, and no link hides it", () => {
    const { cfg, lines, deps } = oldInstall();
    writeFileSync(join(cfg, "herdr.herdwise", ".env"), "HERDWISE_PORT=1\n");
    migrate(deps);
    expect(readFileSync(join(cfg, "herdr.herdwise", ".env"), "utf8")).toBe("HERDWISE_PORT=1\n");
    expect(readFileSync(join(cfg, "herdr.collie-board", ".env"), "utf8")).toContain("9000");
    expect(lstatSync(join(cfg, "herdr.collie-board")).isSymbolicLink()).toBe(false);
    expect(lines.some((l) => l.includes("merge them by hand"))).toBe(true);
  });

  it("a move that needs a person keeps the old unit file, so the machine is never left without one", () => {
    const { home, cfg, deps } = oldInstall();
    writeFileSync(join(cfg, "herdr.herdwise", ".env"), "HERDWISE_PORT=1\n");
    expect(migrate(deps)).toBe(false);
    expect(existsSync(join(home, ".config", "systemd", "user", "collie-board.service"))).toBe(true);
  });

  it("two board databases: the bigger one stays in use, the other is set aside, nothing deleted", () => {
    const { home, lines, deps } = oldInstall();
    mkdirSync(join(home, ".local", "state", "herdwise"), { recursive: true });
    writeFileSync(join(home, ".local", "state", "herdwise", "board.db"), "x"); // an empty board opened too early
    expect(migrate(deps)).toBe(true);
    const dir = join(home, ".local", "state", "herdwise");
    expect(readFileSync(join(dir, "board.db"), "utf8")).toBe("cards");
    const aside = readdirSync(dir).find((f) => f.startsWith("board.db.aside-"))!;
    expect(readFileSync(join(dir, aside), "utf8")).toBe("x");
    expect(lines.some((l) => l.includes("two board databases"))).toBe(true);
  });

  it("Herdr down: no link beside the old entry, and the next start retries", () => {
    const { calls, deps } = oldInstall();
    migrate({ ...deps, run: (a) => (calls.push(a.join(" ")), a[2] === "unlink" ? 1 : 0) });
    expect(calls).not.toContain("herdr plugin link /checkout");
    calls.length = 0;
    migrate(deps); // Herdr is back
    expect(calls).toEqual(["herdr plugin unlink herdr.collie-board", "herdr plugin link /checkout"]);
    calls.length = 0;
    migrate(deps);
    expect(calls).toEqual([]);
  });

  it("leaves a Herdr-managed install's registration to Herdr, and says what to run", () => {
    const { calls, lines, deps } = oldInstall();
    migrate({ ...deps, managed: true });
    expect(calls.some((c) => c.startsWith("herdr plugin"))).toBe(false);
    expect(lines.some((l) => l.includes("herdr plugin uninstall herdr.collie-board"))).toBe(true);
  });

  /** Refuses, as Windows does for a file still open, the renames `locked` picks. */
  const refusing = (locked: (from: string) => boolean, code = "EPERM") => (from: string, to: string) => {
    if (locked(from)) throw Object.assign(new Error(`${code}: operation not permitted, rename '${from}'`), { code });
    renameSync(from, to);
  };
  const noSleep = () => {};

  it("a rename refused twice, then accepted, is a complete migration", () => {
    for (const code of ["EPERM", "EBUSY", "EACCES"]) {
      const { home, deps } = oldInstall();
      const state = join(home, ".local", "state", "collie-board");
      let refusals = 0;
      const rename = refusing((from) => from === state && refusals++ < 2, code);
      expect(migrate({ ...deps, rename, sleep: noSleep })).toBe(true);
      expect(refusals).toBe(3);
      expect(readFileSync(join(home, ".local", "state", "herdwise", "board.db"), "utf8")).toBe("cards");
      expect(lstatSync(state).isSymbolicLink()).toBe(true);
    }
  });

  it("a rename always refused leaves the data where it was and says how to finish; the next run finishes", () => {
    const { home, lines, deps } = oldInstall();
    const state = join(home, ".local", "state", "collie-board");
    expect(migrate({ ...deps, rename: refusing((from) => from === state), sleep: noSleep })).toBe(false);
    expect(readFileSync(join(state, "board.db"), "utf8")).toBe("cards");
    expect(existsSync(join(home, ".local", "state", "herdwise"))).toBe(false);
    expect(lines.some((l) => l.startsWith(`error: could not move ${state}`))).toBe(true);
    expect(lines.at(-1)).toContain("herdr plugin action invoke update --plugin herdr.herdwise");

    expect(migrate(deps)).toBe(true); // released
    expect(readFileSync(join(home, ".local", "state", "herdwise", "board.db"), "utf8")).toBe("cards");
    expect(lstatSync(state).isSymbolicLink()).toBe(true);
  });

  it("board.db, -wal and -shm move together or not at all, whichever is locked", () => {
    const files = ["board.db", "board.db-wal", "board.db-shm"];
    for (const locked of files) {
      const { home, deps } = oldInstall();
      const from = join(home, ".local", "state", "collie-board");
      const to = join(home, ".local", "state", "herdwise");
      mkdirSync(to, { recursive: true }); // it exists already: entries move one by one
      for (const f of files) writeFileSync(join(from, f), f);
      expect(migrate({ ...deps, rename: refusing((p) => p === join(from, locked)), sleep: noSleep })).toBe(false);
      expect(readdirSync(to)).toEqual([]);
      for (const f of files) expect(readFileSync(join(from, f), "utf8")).toBe(f);

      expect(migrate(deps)).toBe(true);
      for (const f of files) expect(readFileSync(join(to, f), "utf8")).toBe(f);
    }
  });

  it("a stray -wal at the new path is set aside, never paired with the old board.db", () => {
    const { home, deps } = oldInstall();
    const from = join(home, ".local", "state", "collie-board");
    const to = join(home, ".local", "state", "herdwise");
    mkdirSync(to, { recursive: true });
    writeFileSync(join(from, "board.db-wal"), "wal");
    writeFileSync(join(to, "board.db-wal"), "stray");
    expect(migrate(deps)).toBe(true);
    expect(readFileSync(join(to, "board.db"), "utf8")).toBe("cards");
    expect(readFileSync(join(to, "board.db-wal"), "utf8")).toBe("wal");
    expect(readdirSync(to).some((f) => f.startsWith("board.db-wal.aside-"))).toBe(true);
  });

  it("an update-step in both config dirs does not block: the new one stays", () => {
    const { cfg, deps } = oldInstall();
    writeFileSync(join(cfg, "herdr.collie-board", "update-step"), "fetch\n");
    writeFileSync(join(cfg, "herdr.herdwise", "update-step"), "restart\n");
    expect(migrate(deps)).toBe(true);
    expect(readFileSync(join(cfg, "herdr.herdwise", "update-step"), "utf8")).toBe("restart\n");
    expect(lstatSync(join(cfg, "herdr.collie-board")).isSymbolicLink()).toBe(true);
  });

  it("on Windows, waits for the killed pid to be gone before moving, and not for ever", () => {
    for (const exitsAfter of [3, Infinity]) {
      const { home, deps } = oldInstall();
      const APPDATA = join(home, "AppData");
      const old = join(APPDATA, "herdr", "plugins", "config", "herdr.collie-board");
      mkdirSync(old, { recursive: true });
      writeFileSync(join(old, "collie.pid"), "4242");
      const seen: string[] = [];
      let polls = 0;
      const ok = migrate({
        ...deps,
        platform: "win32",
        env: { APPDATA },
        run: (a) => (seen.push(a[0]!), 0),
        alive: (pid) => (expect(pid).toBe(4242), seen.push("alive?"), polls++ < exitsAfter),
        sleep: noSleep,
        rename: (from, to) => (seen.push("rename"), renameSync(from, to)),
      });
      expect(ok).toBe(true);
      expect(seen.indexOf("taskkill")).toBeLessThan(seen.indexOf("alive?"));
      expect(seen.lastIndexOf("alive?")).toBeLessThan(seen.indexOf("rename"));
      if (exitsAfter === 3) expect(polls).toBe(4);
    }
  });
});
