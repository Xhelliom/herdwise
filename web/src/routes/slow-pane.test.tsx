import { act, render, screen } from "@testing-library/react";
import { createBrowserRouter, Outlet, RouterProvider, useLoaderData } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ConnectionBanner } from "@/components/connection-banner";
import { usePolling } from "@/hooks/use-polling";
import { __resetConnectionHealth } from "@/lib/connection-health";
import { paneLoader, rootLoader, ROOT_ROUTE_ID, type HomeData, type PaneData } from "@/lib/loaders";
import { attachTick, tickDataStrategy } from "@/lib/tick";
import { fixtureSnapshot } from "@/test/handlers";

// The whole loop that blinked: the poll, the two loaders, the stall signal and the banner. Only fetch is fake.
let paneDown = false;
let bridgeDown = false;

function Root() {
  const data = useLoaderData() as HomeData;
  usePolling(data, "w1:p1");
  return (
    <>
      <ConnectionBanner bridge={data.bridge} error={data.error} authError={data.authError} />
      <Outlet />
    </>
  );
}
const Pane = () => <pre>{(useLoaderData() as PaneData).text}</pre>;

beforeEach(() => {
  vi.useFakeTimers();
  __resetConnectionHealth();
  paneDown = bridgeDown = false;
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", async (url: string) => {
    if (bridgeDown) throw new TypeError("network failed");
    if (url.includes("/api/snapshot")) return json(fixtureSnapshot);
    if (!url.includes("/api/pane/")) return new Response("", { status: 404 });
    if (!paneDown) return json({ paneId: "w1:p1", text: "the conversation", truncated: false, revision: 0 });
    await new Promise((r) => setTimeout(r, 5_000)); // the bridge's own timeout on the terminal
    return new Response("herdr read failed: timed out after 5000ms", { status: 502 });
  });
  window.history.pushState(null, "", "/pane/w1%3Ap1");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.pushState(null, "", "/");
});

async function open() {
  const router = createBrowserRouter(
    [{ id: ROOT_ROUTE_ID, path: "/", loader: rootLoader, element: <Root />, children: [{ path: "pane/:paneId", loader: paneLoader, element: <Pane /> }] }],
    { dataStrategy: tickDataStrategy },
  );
  attachTick(router);
  render(<RouterProvider router={router} />);
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(screen.getByText("the conversation")).toBeInTheDocument();
  return router;
}

/** Everything the banner said over `ms`, looked at twice a second. */
async function watch(ms: number): Promise<Set<string>> {
  const said = new Set<string>();
  for (let t = 0; t < ms; t += 500) {
    await act(() => vi.advanceTimersByTimeAsync(500));
    for (const w of ["Reconnecting…", "Connected"]) if (screen.queryByText(w)) said.add(w);
    if (screen.queryByRole("alert")) said.add("alert");
  }
  return said;
}

it("one terminal that answers 502 after 5 s never shows the banner, and its conversation stays", async () => {
  const router = await open();
  paneDown = true;
  expect([...(await watch(40_000))]).toEqual([]);
  expect(screen.getByText("the conversation")).toBeInTheDocument();
  router.dispose();
});

it("a bridge that stops answering still shows it", async () => {
  const router = await open();
  bridgeDown = true;
  expect([...(await watch(30_000))]).toEqual(expect.arrayContaining(["Reconnecting…", "alert"]));
  expect(screen.getByText("the conversation")).toBeInTheDocument();
  router.dispose();
});
