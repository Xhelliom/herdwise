import { expect, test } from "bun:test";

import type { BoardContext } from "./board-routes.ts";
import { handleHelpRoute } from "./help-routes.ts";
import { parseAuth } from "./usage.ts";

test("parseAuth: only an explicit loggedIn:false blocks", () => {
  expect(parseAuth('{"loggedIn":false}')).toBe("loggedOut");
  expect(parseAuth('{"loggedIn":true}')).toBe("ok");
  expect(parseAuth("unknown command")).toBe("ok");
});

test("POST /api/help without Claude Code refuses before launching anything", async () => {
  const ctx = {
    cfg: { boardAgentKind: "claude" },
    engine: { current: () => ({ agents: [], shellPanes: [] }) },
    guard: () => null,
    json: (data: unknown, status = 200) => Response.json(data, { status }),
  } as unknown as BoardContext;
  const res = await handleHelpRoute("/api/help", new Request("http://x/api/help", { method: "POST" }), ctx, async () => "missing");
  expect(res?.status).toBe(409);
  expect(await res?.json()).toMatchObject({ kind: "claude-missing" });
});
