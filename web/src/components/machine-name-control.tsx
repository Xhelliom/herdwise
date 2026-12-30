import { useEffect, useState } from "react";

import { useT } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { boardErrorMessage } from "@/lib/board";
import { cachedShortName, clearPeerCache, saveShortName } from "@/lib/peers";

// Settings → Peers: the name this machine is shown under, in the header and on the installed app.
export function MachineNameControl() {
  const t = useT();
  const [saved, setSaved] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    cachedShortName()
      .then((n) => {
        if (!live) return;
        setSaved(n);
        setName(n);
      })
      .catch((e) => live && setError(boardErrorMessage(e)));
    return () => {
      live = false;
    };
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await saveShortName(name.trim());
      setSaved(name.trim());
      clearPeerCache(); // the header rereads it
    } catch (err) {
      setError(boardErrorMessage(err));
    }
  };

  return (
    <Card className="gap-2 p-4">
      <form onSubmit={save} className="flex flex-col gap-2">
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("machines.shortName")}
          <span className="flex gap-2">
            <input
              value={name}
              maxLength={12}
              disabled={saved === null}
              onChange={(e) => setName(e.target.value)}
              className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 font-normal"
            />
            <Button type="submit" disabled={saved === null || name.trim() === saved}>
              {t("machines.shortName.save")}
            </Button>
          </span>
        </label>
      </form>
      <p className="text-sm text-muted-foreground">{t("machines.shortName.hint")}</p>
      <p className="text-xs text-muted-foreground">{t("machines.shortName.installed")}</p>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </Card>
  );
}
