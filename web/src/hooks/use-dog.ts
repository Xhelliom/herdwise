import { useEffect, useState } from "react";

import { cachedMachine, knownDog, onPeerCacheClear } from "@/lib/peers";

/** This machine's dog, reread when Settings changes it. A failed read keeps the last one known. */
export function useDog() {
  const [dog, setDog] = useState(knownDog);
  useEffect(() => {
    let live = true;
    const load = () => {
      cachedMachine()
        .then((m) => live && setDog(m.icon))
        .catch(() => {});
    };
    load();
    const off = onPeerCacheClear(load);
    return () => {
      live = false;
      off();
    };
  }, []);
  return dog;
}
