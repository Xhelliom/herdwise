import { useCallback, useEffect, useState } from "react";

import {
  disablePush,
  enablePush,
  getPushState,
  isPushDisabledByUser,
  type EnableResult,
  type PushState,
} from "@/lib/push";

// On mount and on each return to the foreground (an installed PWA is resumed far more often than
// reloaded), subscribe to Web Push and re-send the subscription — unless the user turned it off in
// Settings. Best-effort and silent: service workers + Push need a secure context, so over plain HTTP
// this no-ops. The subscribe flow lives in lib/push so the settings page can reuse it.
export function usePushSetup() {
  useEffect(() => {
    const setup = () => {
      if (isPushDisabledByUser()) return;
      enablePush().catch((e) => console.warn("[push] setup skipped:", e));
    };
    // A return to the foreground never prompts: only a permission already granted is refreshed.
    const onVisible = () => {
      if (document.visibilityState === "visible" && globalThis.Notification?.permission === "granted") setup();
    };
    setup();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
}

// Settings-page controller: the current push state plus an enable/disable action that refreshes it.
export function usePushControl() {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setState(await getPushState());
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const setEnabled = useCallback(
    async (enabled: boolean): Promise<EnableResult> => {
      setBusy(true);
      try {
        if (enabled) {
          const res = await enablePush();
          await refresh();
          return res;
        }
        await disablePush();
        await refresh();
        return { ok: true };
      } finally {
        setBusy(false);
      }
    },
    [refresh],
  );

  return { state, busy, setEnabled };
}
