import { describe, expect, it } from "bun:test";

import { PANE_HEADER, type BoardContext } from "./board-routes.ts";
import { BoardDb } from "./db.ts";
import type { GitRunner } from "./git.ts";
import { Hlc } from "./journal.ts";
import { JournalSync, type JournalGit } from "./journal-sync.ts";
import { guardedBranches, handleMainBranchRoute } from "./main-branch.ts";
import { protectedRefusal } from "./merge-policy.ts";

const gh = (o: { main?: string | null; protected?: boolean; rules?: string[] } = {}): GitRunner => async (args) => {
  const out = (v: unknown) => ({ ok: true, stdout: JSON.stringify(v), stderr: "" });
  if (o.main === null) return { ok: false, stdout: "", stderr: "no" };
  if (args[1] === "view") return out({ defaultBranchRef: { name: o.main ?? "trunk" } });
  if (args[1]!.includes("/rules/")) return out((o.rules ?? []).map((type) => ({ type })));
  return out({ protected: o.protected ?? false });
};

const git: JournalGit = {
  receive: async () => ({ ok: true, entries: [] }),
  send: async () => ({ ok: true, pushed: false }),
  email: async () => "me@t",
  remotes: async () => ["origin"],
  forget: async () => {},
  moves: async () => false,
  note: async () => {},
  setAside: async () => async () => {},
  publish: async () => ({ ok: true }),
  own: async () => [],
  people: async () => [],
};

const sync = (db: BoardDb) => new JournalSync(db, new Hlc("aaaaaaaaaaaa", () => 1), git, () => 1);

describe("the main branch's protection", () => {
  it("is off on a repo never asked about, shared or not", async () => {
    const db = new BoardDb(":memory:");
    db.setRepoShare("/r/old", "origin");
    expect(db.repoProtectMain("/r/old")).toBeNull();
    expect(await guardedBranches(db, "/r/old", gh())).toEqual([]);
  });

  it("guards the branch GitHub announces, and refuses every base when it cannot be read", async () => {
    const db = new BoardDb(":memory:");
    db.setRepoProtectMain("/r", true);
    expect(protectedRefusal(await guardedBranches(db, "/r", gh()), "trunk")).toContain("trunk is protected");
    expect(protectedRefusal(await guardedBranches(db, "/r", gh()), "feature")).toBeNull();
    expect(protectedRefusal(await guardedBranches(db, "/r", gh({ main: null })), "feature")).toContain("main branch");
  });

  it("is checked by activating the share, and the operator's choice is never reset", async () => {
    const db = new BoardDb(":memory:");
    await sync(db).activate("/mb/a", "origin", async () => "b");
    expect(db.repoProtectMain("/mb/a")).toBe(true);
    db.setRepoProtectMain("/mb/a", false);
    sync(db).deactivate("/mb/a");
    expect(db.repoProtectMain("/mb/a")).toBe(false); // survives the row's pruning
    await sync(db).activate("/mb/a", "origin", async () => "b");
    expect(db.repoProtectMain("/mb/a")).toBe(false);
  });

  it("takes the box as ticked in the activation dialog, and leaves an already shared repo alone", async () => {
    const db = new BoardDb(":memory:");
    await sync(db).activate("/mb/b", "origin", async () => "b", false);
    expect(db.repoProtectMain("/mb/b")).toBe(false);
    db.setRepoShare("/mb/c", "origin");
    await sync(db).activate("/mb/c", "origin", async () => "b");
    expect(db.repoProtectMain("/mb/c")).toBeNull();
  });
});

describe("/api/repos/main-branch", () => {
  const db = () => new BoardDb(":memory:");
  const call = (store: BoardDb, method: string, run: GitRunner, body?: unknown, pane?: string) => {
    const req = new Request(`http://x/api/repos/main-branch?repo=/r`, {
      method,
      headers: { "content-type": "application/json", ...(pane ? { [PANE_HEADER]: pane } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const ctx = {
      db: store,
      guard: () => null,
      audit: { record: () => {} },
      json: (v: unknown, status = 200) => Response.json(v, { status }),
      text: (v: string, status = 200) => new Response(v, { status }),
    } as unknown as BoardContext;
    return handleMainBranchRoute("/api/repos/main-branch", req, ctx, run);
  };

  it("says the real name, the choice, and whether GitHub protects it", async () => {
    const got = await (await call(db(), "GET", gh(), undefined, "w1:p1"))!.json();
    expect(got).toEqual({ main: "trunk", protect: false, choice: null, githubProtected: false, protectedBranches: [] });
    expect(await (await call(db(), "GET", gh({ protected: true })))!.json()).toMatchObject({ githubProtected: true });
    expect(await (await call(db(), "GET", gh({ rules: ["pull_request"] })))!.json()).toMatchObject({ githubProtected: true });
    expect(await (await call(db(), "GET", gh({ main: null })))!.json()).toMatchObject({ main: null, githubProtected: null });
  });

  it("is the operator's to write; unchecking also lifts a main branch listed by hand", async () => {
    const store = db();
    store.setRepoProtectedBranches("/r", ["trunk", "prod"]);
    expect(await (await call(store, "GET", gh()))!.json()).toMatchObject({ protect: true });
    expect((await call(store, "POST", gh(), { path: "/r", protect: false }, "w1:p1"))!.status).toBe(403);
    expect(await (await call(store, "POST", gh(), { path: "/r", protect: false }))!.json()).toMatchObject({ protect: false, protectedBranches: ["prod"] });
    expect(store.repoProtectMain("/r")).toBe(false);
  });
});
