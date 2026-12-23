import { expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BoardDb } from "./db.ts";
import { boardRepoRoot } from "./docs.ts";
import { runGit, type GitRunner } from "./git.ts";
import { listRepos, repoRootOf } from "./repos.ts";

const snap = { agents: [], shellPanes: [], workspaces: [], tabs: [], bridge: "connected" as const };

async function withDir(run: (dir: string) => Promise<void>) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "repos-")));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** What git itself answers, by the two commands `repoRootOf` falls back to. */
async function askGit(cwd: string): Promise<string | null> {
  const top = await runGit(["rev-parse", "--show-toplevel"], cwd);
  if (!top.ok) return null;
  const common = (await runGit(["rev-parse", "--path-format=absolute", "--git-common-dir"], cwd)).stdout.trim();
  return common.endsWith("/.git") ? common.slice(0, -5) : top.stdout.trim();
}

test("the root read off disk is git's, and a plain repo or its worktree spawns nothing", async () => {
  await withDir(async (dir) => {
    const repo = join(dir, "app");
    await mkdir(join(repo, "src", "deep"), { recursive: true });
    const id = ["-c", "user.name=t", "-c", "user.email=t@t"];
    await runGit(["init", "-q", "-b", "main"], repo);
    await runGit([...id, "commit", "-q", "--allow-empty", "-m", "x"], repo);
    await runGit(["worktree", "add", "-q", join(dir, "wt")], repo);
    await symlink(repo, join(dir, "link"));
    let spawned = 0;
    const git: GitRunner = (...a) => (spawned++, runGit(...a));
    for (const cwd of [repo, join(repo, "src", "deep"), join(dir, "wt"), join(dir, "link")]) {
      expect(await repoRootOf(cwd, git)).toBe(repo);
      expect(await askGit(cwd)).toBe(repo);
    }
    expect(spawned).toBe(0);
    // Everything else is still git's to answer.
    await runGit(["init", "-q", `--separate-git-dir=${join(dir, "elsewhere")}`, join(dir, "sep")], dir);
    for (const cwd of [join(repo, ".git"), join(dir, "sep"), dir]) expect(await repoRootOf(cwd, git)).toBe(await askGit(cwd));
    expect(spawned).toBeGreaterThan(0);
  });
});

test("the scan finds a repo, one behind a symlink too, and a new one on the next call", async () => {
  await withDir(async (dir) => {
    const db = new BoardDb(":memory:");
    await mkdir(join(dir, "real", ".git"), { recursive: true });
    await mkdir(join(dir, "root", "org", "one", ".git"), { recursive: true });
    await symlink(join(dir, "real"), join(dir, "root", "linked"));
    const paths = async () => (await listRepos(db, snap, [join(dir, "root")])).map((r) => r.path).sort();
    expect(await paths()).toEqual([join(dir, "root", "linked"), join(dir, "root", "org", "one")]);
    await mkdir(join(dir, "root", "two", ".git"), { recursive: true });
    expect(await paths()).toContain(join(dir, "root", "two"));
  });
});

test("a carded repo is known without the herd or the scan; an unknown one still goes through both", async () => {
  await withDir(async (dir) => {
    const db = new BoardDb(":memory:");
    for (const name of ["carded", "scanned", "stranger"]) await runGit(["init", "-q", join(dir, name === "scanned" ? "root/scanned" : name)], dir);
    db.createCard({ title: "t", repoPath: join(dir, "carded") });
    let herdReads = 0;
    const ctx = { db, cfg: { boardRepoRoots: [join(dir, "root")] }, engine: { current: () => (herdReads++, snap) } } as never;
    expect(await boardRepoRoot(join(dir, "carded"), ctx)).toBe(join(dir, "carded"));
    expect(herdReads).toBe(0);
    expect(await boardRepoRoot(join(dir, "root/scanned"), ctx)).toBe(join(dir, "root/scanned"));
    expect(await boardRepoRoot(join(dir, "stranger"), ctx)).toBeNull();
  });
});
