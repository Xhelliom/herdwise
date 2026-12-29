import { afterEach, describe, expect, it } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { gitFreeEnv, pathWith, writeFakeBin } from "./test-env.ts";

// git hands its hooks GIT_DIR & co. A test that forgets gitFreeEnv then writes in the repository
// being pushed (a commit « init » on a card's branch, incident 10/11): the hook strips them itself.

const hook = join(import.meta.dir, "git-hooks/pre-push");
let tmp = "";
afterEach(() => tmp && rmSync(tmp, { recursive: true, force: true }));

describe.skipIf(process.platform === "win32" || !Bun.which("bash"))("pre-push", () => {
  it("runs the suites with no GIT_* variable, so a forgetful test cannot move a ref of the pushed repo", () => {
    tmp = mkdtempSync(join(tmpdir(), "pre-push-"));
    const repo = join(tmp, "repo");
    const bin = join(tmp, "bin");
    const seen = join(tmp, "seen");
    mkdirSync(join(repo, "scripts"), { recursive: true });
    mkdirSync(join(repo, "web"));
    mkdirSync(bin);
    cpSync(join(import.meta.dir, "check-untracked.sh"), join(repo, "scripts/check-untracked.sh"));
    writeFileSync(join(repo, "scripts/herdwise-ctl.test.sh"), "");
    writeFileSync(join(repo, "web/.gitkeep"), "");
    const git = (...a: string[]) => Bun.spawnSync(["git", "-C", repo, ...a], { env: gitFreeEnv }).stdout.toString();
    git("init", "-q");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "real");
    const refs = () => git("for-each-ref") + git("rev-parse", "HEAD");
    const before = refs();
    expect(before).not.toBe("");

    // Every suite the hook starts is this `bun`: it records the GIT_* it was given, then does what a
    // test without gitFreeEnv does — `git init` + commit in a temp directory.
    writeFakeBin(bin, "bun", {
      sh: `env | grep '^GIT_' >> "${seen}"; echo ran >> "${seen}"
d=$(mktemp -d "${tmp}/fixture.XXXXXX") && cd "$d" && git init -q && git -c user.name=t -c user.email=t@t commit -q --allow-empty -m init`,
      cmd: "exit /b 0",
    });

    const r = Bun.spawnSync(["bash", hook], {
      cwd: repo,
      env: {
        ...gitFreeEnv,
        PATH: pathWith(bin),
        GIT_DIR: join(repo, ".git"),
        GIT_WORK_TREE: repo,
        GIT_INDEX_FILE: join(repo, ".git/index"),
        GIT_AUTHOR_NAME: "t",
      },
    });
    expect(r.exitCode).toBe(0);
    expect(readFileSync(seen, "utf8")).toMatch(/^(ran\n)+$/);
    expect(refs()).toBe(before);
  });
});

// A green suite on a commit is not replayed on that commit: `bun run check` or the pre-push notes it
// (scripts/tests-passed.sh), and only that commit, alone and on a clean tree, is pushed without them.
describe.skipIf(process.platform === "win32" || !Bun.which("bash"))("pre-push after a green check", () => {
  const zero = "0".repeat(40);
  let repo = "";
  let log = "";
  let env: Record<string, string | undefined> = {};

  const git = (...a: string[]) =>
    Bun.spawnSync(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { env: gitFreeEnv }).stdout.toString().trim();
  const line = (sha: string, ref = "refs/heads/x") => `${ref} ${sha} ${ref} ${zero}\n`;

  function setup() {
    tmp = mkdtempSync(join(tmpdir(), "pre-push-"));
    repo = join(tmp, "repo");
    log = join(tmp, "log");
    const bin = join(tmp, "bin");
    mkdirSync(join(repo, "scripts"), { recursive: true });
    mkdirSync(join(repo, "web"));
    mkdirSync(bin);
    for (const f of ["check.sh", "check-untracked.sh", "tests-passed.sh"]) cpSync(join(import.meta.dir, f), join(repo, "scripts", f));
    writeFileSync(join(repo, "scripts/herdwise-ctl.test.sh"), `echo ctl >> "${log}"`);
    writeFileSync(join(repo, "web/.gitkeep"), "");
    writeFakeBin(bin, "bun", { sh: `echo "$*" >> "${log}"; [ -z "\${DURING:-}" ] || eval "$DURING"`, cmd: "exit /b 0" });
    env = { ...gitFreeEnv, PATH: pathWith(bin) };
    git("init", "-q");
    git("add", "-A");
    git("commit", "-q", "-m", "real");
  }

  function run(script: string, stdin = "", extra: Record<string, string> = {}) {
    writeFileSync(log, "");
    const r = Bun.spawnSync(["bash", script], { cwd: repo, env: { ...env, ...extra }, stdin: Buffer.from(stdin) });
    expect(r.exitCode).toBe(0);
    return { out: r.stdout.toString() + r.stderr.toString(), ran: readFileSync(log, "utf8").split("\n").filter(Boolean) };
  }
  const check = (extra?: Record<string, string>) => run(join(repo, "scripts/check.sh"), "", extra);
  const push = (stdin: string) => run(hook, stdin);
  const head = () => git("rev-parse", "HEAD");
  const typechecks = ["run typecheck", "run typecheck"];
  const all = [...typechecks, "run test:bun", "ctl", "run test"];

  it("skips the suites, not the typecheck, on the commit `bun run check` ran green, and says so", () => {
    setup();
    check();
    const r = push(line(head()));
    expect(r.ran).toEqual(typechecks);
    expect(r.out).toContain("skipping test suite");
  });

  it("replays everything on any doubt: no note, dirty tree, another commit, several refs", () => {
    setup();
    expect(push(line(head())).ran).toEqual(all); // no note (this push writes one)
    rmSync(join(repo, ".git/collie-tests-passed"));
    check();
    writeFileSync(join(repo, "web/.gitkeep"), "changed");
    expect(push(line(head())).ran).toEqual(all);
    git("checkout", "-q", "--", "web/.gitkeep");
    check();
    expect(push(line(head()) + line(head(), "refs/heads/y")).ran).toEqual(all);
    expect(push("").ran).toEqual(all);
    const first = head();
    git("commit", "-q", "--allow-empty", "-m", "second");
    check();
    expect(push(line(first)).ran).toEqual(all); // not HEAD
    git("commit", "-q", "--allow-empty", "-m", "third");
    expect(push(line(head())).ran).toEqual(all); // HEAD is not the noted commit
  });

  it("the check notes nothing when the tree was dirty at its start or HEAD moved during the run", () => {
    setup();
    // The fake `bun` runs DURING on its last call, the web suite.
    const during = (cmd: string) => ({ DURING: `if [ "$*" = "run test" ]; then ${cmd}; fi` });
    writeFileSync(join(repo, "web/.gitkeep"), "changed");
    check(during(`git -C "${repo}" checkout -q -- web/.gitkeep`));
    expect(push(line(head())).ran).toEqual(all);
    rmSync(join(repo, ".git/collie-tests-passed"));
    check(during(`git -C "${repo}" -c user.name=t -c user.email=t@t commit -q --allow-empty -m mid`));
    expect(push(line(head())).ran).toEqual(all);
  });
});
