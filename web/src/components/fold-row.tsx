import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import { useIsDesktop } from "@/hooks/use-media-query";

// A project setting folded to one line showing its value; on a wide screen it opens by itself.
export function FoldRow({ title, value, children }: { title: string; value: string; children: ReactNode }) {
  const desktop = useIsDesktop();
  return (
    <details open={desktop} className="group rounded-lg border border-border px-2.5 py-2">
      <summary className="flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
        <span className="shrink-0 font-medium">{title}</span>
        <span className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">{value}</span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground group-open:rotate-90" />
      </summary>
      <div className="flex flex-col gap-2.5 pt-2.5">{children}</div>
    </details>
  );
}
