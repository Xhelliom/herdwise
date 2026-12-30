import { act, render, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";

import { NavMark } from "./app-nav";
import { BootSplash } from "@/routes/root";
import { CONNECTION_LOST_MS } from "@/hooks/use-connection-lost";
import { __resetConnectionHealth } from "@/lib/connection-health";
import { clearPeerCache } from "@/lib/peers";
import { server } from "@/test/setup";

// The in-app mark and the "Not connected" screen follow the dog picked for this machine.
const answer = (icon: string) => server.use(http.get("/api/machine-name", () => HttpResponse.json({ shortName: "", icon })));
const src = (c: HTMLElement) => c.querySelector("img")?.getAttribute("src");
const mark = () => render(<NavMark gallop={false} lost={false} size={32} />);

describe("the machine's dog in the app", () => {
  beforeEach(() => clearPeerCache());
  afterEach(() => {
    vi.useRealTimers();
    document.head.innerHTML = "";
  });

  it("shows the chosen dog, and follows a change in Settings", async () => {
    answer("bobtail");
    const { container } = mark();
    await waitFor(() => expect(src(container)).toBe("/icons/bobtail/favicon.svg"));
    answer("corgi");
    act(() => clearPeerCache());
    await waitFor(() => expect(src(container)).toBe("/icons/corgi/favicon.svg"));
  });

  it("starts from the page's own icon link, so no kelpie shows first", () => {
    document.head.innerHTML = '<link rel="icon" type="image/svg+xml" href="/icons/bouvier/favicon.svg">';
    expect(src(mark().container)).toBe("/icons/bouvier/favicon.svg");
  });

  it("keeps the dog on 'Not connected' with the bridge down, over a precached kelpie page", async () => {
    answer("bobtail");
    const first = mark();
    await waitFor(() => expect(src(first.container)).toBe("/icons/bobtail/favicon.svg"));
    first.unmount();
    document.head.innerHTML = '<link rel="icon" type="image/svg+xml" href="/favicon.svg">';
    server.use(http.get("/api/machine-name", () => HttpResponse.error()));
    clearPeerCache();
    vi.useFakeTimers();
    __resetConnectionHealth();
    const { container } = render(<BootSplash />);
    act(() => vi.advanceTimersByTime(CONNECTION_LOST_MS));
    expect(src(container)).toBe("/icons/bobtail/favicon.svg");
  });

  it("is the kelpie when nothing is known and the read fails", async () => {
    server.use(http.get("/api/machine-name", () => HttpResponse.error()));
    const { container } = mark();
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(src(container)).toBe("/favicon.svg");
  });
});
