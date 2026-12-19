import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Rocket } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import { useT } from "@/i18n";
import { boardErrorMessage, fetchPromotionTargets, preparePromotion, prPath, type Promotion } from "@/lib/board";
import { setStatus } from "@/lib/status";
import { cn } from "@/lib/utils";

const BUTTON = cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 text-sm");

// « Préparer la mise en prod » (bridge/promote.ts): there only when the project has a work branch and
// a protected branch other than it. The PR it opens is merged on GitHub, never here.
export function PromoteButton({ repo }: { repo: string }) {
  const t = useT();
  const [targets, setTargets] = useState<string[]>([]);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Promotion | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    setTargets([]);
    setAsking(false);
    setDone(null);
    fetchPromotionTargets(repo, ac.signal)
      .then((r) => setTargets(r.targets))
      .catch(() => {});
    return () => ac.abort();
  }, [repo]);
  if (!targets.length) return null;

  async function send(target: string) {
    setAsking(false);
    setBusy(true);
    setDone(null);
    try {
      setDone(await preparePromotion(repo, target));
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <button type="button" disabled={busy} onClick={() => (targets.length > 1 ? setAsking(!asking) : void send(targets[0]!))} className={cn(BUTTON, "w-full")}>
        <Rocket className="size-4" />
        {t(busy ? "project.promoting" : "project.promote")}
      </button>
      {asking && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>{t("project.promoteWhich")}</span>
          {targets.map((b) => (
            <button key={b} type="button" onClick={() => void send(b)} className={BUTTON}>
              {b}
            </button>
          ))}
        </div>
      )}
      {done && (
        <p role="status" className="text-sm text-muted-foreground">
          {done.state === "nothing" ? (
            t("project.promoteNothing")
          ) : done.number ? (
            <Link to={prPath(repo, done.number)} className="inline-flex min-h-11 items-center font-medium text-foreground underline">
              {t(done.state === "opened" ? "project.promoteOpened" : "project.promoteUpdated", { n: done.number })}
            </Link>
          ) : (
            done.url
          )}
        </p>
      )}
    </div>
  );
}
