import { http, HttpResponse } from "msw";

import { server } from "@/test/setup";
import { readFirstSteps } from "./first-steps";

// Every pane screen mounts the help welcome: it must never cost the card list (1.7 MB on a real board).
function board(repos: object[], cards: object[]) {
  const asked: string[] = [];
  server.use(
    http.get("/api/cards", ({ request }) => {
      asked.push(new URL(request.url).search);
      return HttpResponse.json({ cards, counts: { delivered: 0, doneByRepo: {}, doneByPhase: {} } });
    }),
    http.get("/api/repos", () => HttpResponse.json({ repos })),
    http.get("/api/about", () => HttpResponse.json({ rows: [] })),
    http.get("/api/orchestrator", () => HttpResponse.json({ paneId: null })),
  );
  return asked;
}

describe("readFirstSteps", () => {
  it("asks for no card at all once a project is known", async () => {
    const asked = board([{ path: "/r", name: "r", source: "card" }], [{ id: "c" }]);
    expect(await readFirstSteps()).toMatchObject({ fresh: false, project: true, repo: "/r" });
    expect(asked).toEqual([]);
  });

  it("without a project, tells a fresh install from one with repo-less cards by the summary list", async () => {
    const asked = board([], []);
    expect(await readFirstSteps()).toMatchObject({ fresh: true });
    expect(asked).toEqual(["?view=summary"]);
    board([], [{ id: "c", repoPath: null }]);
    expect(await readFirstSteps()).toMatchObject({ fresh: false });
  });
});
