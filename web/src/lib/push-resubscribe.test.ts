import { http, HttpResponse } from "msw";

import { renderHook, waitFor } from "@testing-library/react";

import { usePushSetup } from "@/hooks/use-push";
import { server } from "@/test/setup";
import { enablePush } from "./push";

// jsdom has no Push API: a PushManager holding one subscription is enough to drive enablePush.
function fakePushManager(endpoint: string) {
  let n = 0;
  const make = (ep: string) => ({
    endpoint: ep,
    options: { applicationServerKey: new Uint8Array([1, 2, 3]).buffer },
    toJSON: () => ({ endpoint: ep }),
    unsubscribe: async () => {
      current = null;
      return true;
    },
  });
  let current: ReturnType<typeof make> | null = make(endpoint);
  const reg = {
    pushManager: {
      getSubscription: async () => current,
      subscribe: async () => (current = make(`fresh-${++n}`)),
    },
  };
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", { permission: "granted" });
  vi.stubGlobal("isSecureContext", true);
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { register: async () => reg } });
}

function bridge(dead: string[]) {
  const posted: string[] = [];
  server.use(
    http.get("/api/config", () => HttpResponse.json({ push: true, vapidPublicKey: "AQID" })),
    http.post("/api/subscribe", async ({ request }) => {
      const { endpoint } = (await request.json()) as { endpoint: string };
      posted.push(endpoint);
      return new HttpResponse(null, { status: dead.includes(endpoint) ? 410 : 204 });
    }),
  );
  return posted;
}

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

it("replaces a subscription the push service has dropped", async () => {
  fakePushManager("old");
  const posted = bridge(["old"]);
  await enablePush();
  expect(posted).toEqual(["old", "fresh-1"]);
});

it("sends the subscription again when the app comes back to the foreground", async () => {
  fakePushManager("old");
  const posted = bridge([]);
  const { unmount } = renderHook(() => usePushSetup());
  await waitFor(() => expect(posted).toEqual(["old"]));
  document.dispatchEvent(new Event("visibilitychange"));
  await waitFor(() => expect(posted).toEqual(["old", "old"]));
  unmount();
});
