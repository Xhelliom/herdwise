import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import { http, HttpResponse } from "msw";

import { server } from "@/test/setup";

// A short network loss must leave the user on their page: the splash is for the first load only.
describe.each([
  ["/pane/w1:p1", "pane"],
  ["/board/project?repo=%2Fr%2Fapp", "project"],
])("outage on %s", (url) => {
  afterEach(() => vi.resetModules());

  it("keeps the page mounted and never shows BootSplash again", async () => {
    window.history.pushState({}, "", url);
    const { App } = await import("./App");
    const { router } = await import("./router");
    render(<App />);
    await waitFor(() => expect(screen.queryByText(/Connecting to the herd/i)).toBeNull());
    expect(router.state.location.pathname + router.state.location.search).toBe(url);
    const before = router.state.location.pathname;

    let down = true;
    server.use(http.all("/api/*", () => (down ? HttpResponse.error() : undefined)));
    const seen: string[] = [];
    const obs = new MutationObserver(() => { if (screen.queryByText(/Connecting to the herd/i)) seen.push("splash"); });
    obs.observe(document.body, { childList: true, subtree: true });
    await act(async () => { await router.revalidate(); });
    await act(async () => { await router.revalidate(); });
    down = false;
    await act(async () => { await router.revalidate(); });
    obs.disconnect();
    expect(seen).toEqual([]);
    expect(router.state.location.pathname).toBe(before);
    expect(router.state.initialized).toBe(true);
  });
});

describe.each([
  ["/pane/w1:p1"],
  ["/board/project?repo=%2Fr%2Fapp"],
])("cold start during an outage on %s", (url) => {
  afterEach(() => vi.resetModules());

  it("stays on the page when the network returns", async () => {
    window.history.pushState({}, "", url);
    server.use(http.all("/api/*", () => HttpResponse.error()));
    const { App } = await import("./App");
    const { router } = await import("./router");
    render(<App />);
    await waitFor(() => expect(router.state.initialized).toBe(true));
    server.resetHandlers();
    await act(async () => { await router.revalidate(); });
    await act(async () => { await router.revalidate(); });
    expect(router.state.location.pathname + router.state.location.search).toBe(url);
  });
});

describe.each([["/pane/w1:p1"], ["/board/project?repo=%2Fr%2Fapp"]])(
  "a fetch aborted by the browser, not the router (a timeout in some WebViews) on %s",
  (url) => {
    afterEach(() => { vi.restoreAllMocks(); vi.resetModules(); });
    it("is an outage like any other: no route error, the page stays", async () => {
      server.use(http.get("/api/repos", () => HttpResponse.json({ repos: [{ path: "/r/app", name: "app" }], hiddenCount: 0 })));
      window.history.pushState({}, "", url);
      const { App } = await import("./App");
      const { router } = await import("./router");
      render(<App />);
      await waitFor(() => expect(router.state.initialized).toBe(true));
      const real = globalThis.fetch;
      vi.spyOn(globalThis, "fetch").mockRejectedValue(new DOMException("timed out", "AbortError"));
      await act(async () => { await router.revalidate(); });
      expect(router.state.errors).toBeNull();
      vi.mocked(globalThis.fetch).mockImplementation(real);
      await act(async () => { await router.revalidate(); });
      expect(router.state.errors).toBeNull();
      expect(router.state.location.pathname + router.state.location.search).toBe(url);
    });
  },
);
