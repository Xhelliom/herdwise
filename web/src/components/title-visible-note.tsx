import { useEffect, useState } from "react";

import { useT } from "@/i18n";
import { fetchPlanExport } from "@/lib/board";

// A board shared on another repository than the code's (ADR 0094): the title still names the branch, the PR
// and the commit over there, so the person writing it is told. Nothing on any other board.
export function TitleVisibleNote({ repo }: { repo: string | null }) {
  const t = useT();
  const [apart, setApart] = useState(false);
  useEffect(() => {
    setApart(false);
    if (!repo) return;
    const ac = new AbortController();
    fetchPlanExport(repo, ac.signal)
      .then((r) => setApart(r.apart === true))
      .catch(() => {});
    return () => ac.abort();
  }, [repo]);
  return apart ? <p className="px-1 text-xs text-muted-foreground">{t("newcard.titleVisible")}</p> : null;
}
