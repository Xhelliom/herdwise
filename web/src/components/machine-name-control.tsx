import { useEffect, useState } from "react";

import { useT } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { boardErrorMessage } from "@/lib/board";
import { cachedMachine, clearPeerCache, dogIcon, DOGS, saveMachine, type Dog, type Machine } from "@/lib/peers";

// Settings → Peers: the name this machine is shown under, in the header and on the installed app, and the dog of that app's icon.
export function MachineNameControl() {
  const t = useT();
  const [saved, setSaved] = useState<Machine | null>(null);
  const [name, setName] = useState("");
  const [icon, setIcon] = useState<Dog | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    cachedMachine()
      .then((m) => {
        if (!live) return;
        setSaved(m);
        setName(m.shortName);
        setIcon(m.icon);
      })
      .catch((e) => live && setError(boardErrorMessage(e)));
    return () => {
      live = false;
    };
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!icon) return;
    setError(null);
    const machine = { shortName: name.trim(), icon };
    try {
      await saveMachine(machine);
      setSaved(machine);
      clearPeerCache(); // the header rereads it
    } catch (err) {
      setError(boardErrorMessage(err));
    }
  };

  return (
    <Card className="gap-2 p-4">
      <form onSubmit={save} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("machines.shortName")}
          <input
            value={name}
            maxLength={12}
            disabled={saved === null}
            onChange={(e) => setName(e.target.value)}
            className="min-w-0 rounded-md border bg-background px-3 py-2 font-normal"
          />
          <span className="font-normal text-muted-foreground">{t("machines.shortName.hint")}</span>
        </label>
        <fieldset disabled={saved === null} className="flex flex-col gap-1">
          <legend className="mb-1 text-sm font-medium">{t("machines.icon")}</legend>
          <div className="grid grid-cols-5 gap-1 sm:max-w-md">
            {DOGS.map((dog) => (
              <label
                key={dog}
                className="flex cursor-pointer flex-col items-center gap-1 rounded-lg border-2 border-transparent px-0.5 py-2 text-xs has-checked:border-primary has-checked:bg-muted has-checked:font-semibold has-focus-visible:ring-2 has-focus-visible:ring-ring"
              >
                <input type="radio" name="machine-icon" className="sr-only" checked={icon === dog} onChange={() => setIcon(dog)} />
                <img src={dogIcon(dog, "favicon.svg")} alt="" className="size-12" />
                {t(`machines.icon.${dog}`)}
              </label>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">{t("machines.icon.hint")}</p>
        </fieldset>
        <Button type="submit" className="self-start" disabled={saved === null || (name.trim() === saved.shortName && icon === saved.icon)}>
          {t("machines.shortName.save")}
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">{t("machines.shortName.installed")}</p>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </Card>
  );
}
