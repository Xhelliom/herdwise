// What the CI must prove (publication review T5, T3, S6): a workflow edit that drops it fails here.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) => readFileSync(join(import.meta.dir, "..", path), "utf8");
const ci = read(".github/workflows/ci.yml");
const release = read(".github/workflows/release.yml");
const fresh = read(".github/workflows/fresh-install.yml");

describe("CI workflows", () => {
  test("every action is pinned to a full SHA, with its version in a comment", () => {
    const uses = [ci, release, fresh].flatMap((yml) => yml.match(/\buses:.*/g) ?? []);
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) expect(line).toMatch(/^uses: [\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  });

  test("ci.yml only reads the repository", () => {
    expect(ci).toMatch(/^permissions:\n  contents: read\n/m);
  });

  test("ci.yml builds the web app, measures both coverages and audits production dependencies", () => {
    expect(ci).toContain("cd web && bun run build");
    expect(ci).toContain("bun run test:bun --coverage");
    expect(ci).toContain("bash scripts/herdwise-ctl.test.sh");
    expect(ci).toContain("cd web && bun run test --coverage");
    expect(ci).toMatch(/run: bun audit --prod$/m);
    expect(ci).toContain("cd web && bun audit --prod");
  });

  // ADR-free rule of package.json: one `--timeout`, because Bun 1.3.14 ignores setDefaultTimeout past the first file.
  test("the backend test timeout is written once, and the gate, pre-push and CI all go through it", () => {
    const { scripts } = JSON.parse(read("package.json"));
    expect(scripts["test:bun"]).toMatch(/^bun test --timeout[ =]\d+ \.\/bridge \.\/scripts$/);
    expect(scripts.test).toStartWith("bun run test:bun && ");
    expect(read("scripts/check.sh")).toContain("bun run test\n");
    expect(read("scripts/git-hooks/pre-push")).toContain("bun run test:bun");
    expect(ci).toContain("bun run test:bun --coverage");
  });

  test("fresh-install.yml replays the install in a container, within 10 minutes, on the commit under test", () => {
    expect(fresh).toContain("scripts/test-fresh-install.sh");
    expect(fresh).toContain("timeout-minutes: 10");
    expect(fresh).toContain("HERDWISE_REF");
    expect(fresh).toMatch(/^permissions:\n  contents: read\n/m);
  });

  test("release.yml cuts once a day and on demand, never on each merge", () => {
    expect(release).toContain('- cron: "0 4 * * *"');
    expect(release).toMatch(/^  workflow_dispatch:$/m);
    expect(release).not.toContain("workflow_run");
  });

  test("release.yml releases a green commit picked by release-commit.ts, before it pushes", () => {
    expect(release).toMatch(/^  actions: read\b/m);
    const pick = release.indexOf("bun scripts/release-commit.ts");
    expect(pick).toBeGreaterThan(-1);
    expect(pick).toBeLessThan(release.indexOf("bun scripts/release.ts"));
    expect(release.indexOf("bun scripts/release.ts")).toBeLessThan(release.indexOf("git push --atomic"));
    expect(release).toContain("GITHUB_STEP_SUMMARY");
  });

  test("@types/bun is a fixed version", () => {
    expect(JSON.parse(read("package.json")).devDependencies["@types/bun"]).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
