import { describe, expect, it } from "bun:test";

import { handleBoardRoute } from "./board-routes.ts";
import { BoardDb } from "./db.ts";
import { lotView } from "./lot.ts";
import { filesCited, lotOverlaps, overlapWarning, sharedFile } from "./lot-overlap.ts";

describe("filesCited", () => {
  it("reads paths and bare file names, not URLs, versions or abbreviations", () => {
    expect(
      filesCited("Edit `bridge/lot.ts` and ./web/src/lib/board.ts, then CLAUDE.md and .adr/0016-x.md. e.g. v1.2, see https://x.io/a.ts"),
    ).toEqual(["bridge/lot.ts", "web/src/lib/board.ts", "CLAUDE.md", ".adr/0016-x.md"]);
  });
  it("is empty for no spec", () => expect(filesCited(null)).toEqual([]));
  it("does not count the script a command runs", () => {
    for (const cmd of ["./tests/run_checks.sh --base storeys", "tests/run_checks.sh quick", "tools/check.py --all", "bash tests/run_checks.sh", "sh -e ./t.sh", "bun run scripts/release.ts", "node scripts/x.mjs", "python3 -u tools/gen.py"])
      expect(filesCited(`run \`${cmd}\` before you stop`)).toEqual([]);
  });
  it("still counts a lone path, a file given as an argument, and prose in backticks", () => {
    expect(filesCited("`tests/run_checks.sh` `./run.sh`")).toEqual(["tests/run_checks.sh", "run.sh"]);
    expect(filesCited("`./tests/run_checks.sh src/app.ts`, `bun test bridge/lot.test.ts`, `prettier --write web/app.tsx`")).toEqual([
      "src/app.ts",
      "bridge/lot.test.ts",
      "web/app.tsx",
    ]);
    expect(filesCited("`bridge/lot.ts filesCited`")).toEqual(["bridge/lot.ts"]);
  });
});

const card = (id: string, spec: string | null, dependsOn: string | null = null) => ({ id, title: id, spec, dependsOn });

describe("lotOverlaps", () => {
  const a = card("a", "touch bridge/run.ts and skills/herdwise/SKILL.md");
  const b = card("b", "also bridge/run.ts");
  const c = card("c", "only web/src/x.tsx");

  it("flags two parallel cards citing the same file", () =>
    expect(lotOverlaps({ maxParallel: null }, [a, b, c])).toEqual([{ cardIds: ["a", "b"], files: ["bridge/run.ts"] }]));
  it("says nothing without a shared file", () => expect(lotOverlaps({ maxParallel: 3 }, [a, c])).toEqual([]));
  it("says nothing for a lot that goes one at a time", () => expect(lotOverlaps({ maxParallel: 1 }, [a, b])).toEqual([]));
  it("says nothing for cards already chained, even through a third", () => {
    expect(lotOverlaps({ maxParallel: 2 }, [a, card("m", null, "a"), card("b", "bridge/run.ts", "m")])).toEqual([]);
  });
  it("never flags cards that share only Markdown docs", () => {
    const docs = "read docs/claude/sketch-module.md, WHY-NOT.md";
    expect(lotOverlaps({ maxParallel: 2 }, [card("x", docs), card("y", `${docs}, README.MD`)])).toEqual([]);
    expect(lotOverlaps({ maxParallel: 2 }, [card("x", `${docs} then src/app.ts`), card("y", `${docs} and src/app.ts`)])).toEqual([
      { cardIds: ["x", "y"], files: ["src/app.ts"] },
    ]);
  });
  it("lets two cards share a test script they only run, not one they also change", () => {
    const run = "check with `./tests/run_checks.sh --base storeys`";
    const x = card("x", `${run}, edit src/a.ts`);
    expect(lotOverlaps({ maxParallel: 2 }, [x, card("y", run)])).toEqual([]);
    expect(sharedFile([x], [card("y", run)])).toBeNull();
    const edits = card("z", `${run}. Modify tests/run_checks.sh`);
    const other = card("w", `${run}. Fix tests/run_checks.sh`);
    expect(sharedFile([edits], [other])).toBe("tests/run_checks.sh");
    expect(lotOverlaps({ maxParallel: 2 }, [edits, other])).toHaveLength(1);
  });
  it("a spec that names no file is never flagged", () => expect(lotOverlaps({ maxParallel: 2 }, [card("x", "refactor"), card("y", "refactor")])).toEqual([]));
  it("warns with the way out", () => {
    expect(overlapWarning([])).toBeNull();
    expect(overlapWarning(lotOverlaps({ maxParallel: 2 }, [a, b]))).toContain("maxParallel to 1");
  });
});

const ctx = (db: BoardDb) =>
  ({
    db,
    engine: { current: () => ({ bridge: "connected", agents: [] }) },
    cfg: {},
    audit: { record: () => {} },
    guard: () => null,
    json: (data: unknown, status = 200) => new Response(JSON.stringify(data), { status }),
    text: (body: string, status: number) => new Response(body, { status }),
  }) as never;

describe("a lot whose cards cite the same file", () => {
  it("POST /api/runs answers with the warning, and the lot carries it", async () => {
    const db = new BoardDb(":memory:");
    const [x, y] = ["x", "y"].map((t) => db.createCard({ title: t, repoPath: "/r", spec: "change bridge/lot.ts" }));
    const post = (cardIds: string[], maxParallel: number | null) =>
      handleBoardRoute("/api/runs", new Request("http://x/api/runs", { method: "POST", body: JSON.stringify({ cardIds, foldInCap: 0, planned: true, maxParallel }) }), ctx(db));
    const res = await post([x!.id, y!.id], 2);
    expect(res!.status).toBe(201);
    const body = (await res!.json()) as { run: { id: string }; overlaps: unknown[]; warning: string | null };
    expect(body.overlaps).toEqual([{ cardIds: [x!.id, y!.id], files: ["bridge/lot.ts"] }]);
    expect(body.warning).toContain("bridge/lot.ts");
    expect(lotView(db, db.getRun(body.run.id)!).overlaps).toHaveLength(1);

    const z = db.createCard({ title: "z", repoPath: "/r", spec: "web/src/app.tsx" });
    const quiet = (await (await post([z.id], 2))!.json()) as { overlaps: unknown[]; warning: string | null };
    expect([quiet.overlaps, quiet.warning]).toEqual([[], null]);
  });
});
