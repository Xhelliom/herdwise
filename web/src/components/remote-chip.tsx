import { Monitor } from "lucide-react";

import { useT } from "@/i18n";
import type { CardView } from "@/lib/board";
import { cn } from "@/lib/utils";

/** Which other machine a card still to be delivered runs on (ADR 0046 §4); nothing for this one. */
export function RemoteChip({ card, className }: { card: CardView; className?: string }) {
  const t = useT();
  const env = card.environment;
  if (!env || card.status === "done" || card.status === "archived") return null;
  return (
    <span
      title={env.name}
      className={cn("flex min-w-0 max-w-full items-center gap-1 rounded-sm bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground", className)}
    >
      <Monitor aria-hidden className="size-3 shrink-0" />
      <span className="sr-only">{t("cardEnv.on", { peer: env.peer })}</span>
      <span aria-hidden className="truncate">
        {env.peer}
      </span>
    </span>
  );
}
