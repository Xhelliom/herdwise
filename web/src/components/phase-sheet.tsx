import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ExternalLink } from "lucide-react";

import { StatusSignal, cardSignal } from "@/components/status-signal";
import { Button } from "@/components/ui/button";
import { BottomSheet } from "@/components/ui/sheet";
import { useT } from "@/i18n";
import { CARD_STATUS_LABEL, cardPath, type CardView } from "@/lib/board";
import type { ProjectPhase } from "@/lib/project";
import { fetchRecette } from "@/lib/recette";

// « View the phase »: what a phase to validate holds — its lots in order, each card with its status, its
// PR and the tests still to run on it — so the operator reads it before validating. Validation stays here.
export function PhaseSheet({ section, repo, onClose, onValidate }: { section: ProjectPhase; repo: string | null; onClose: () => void; onValidate: () => void }) {
  const t = useT();
  // Tests still to run, per card, from the recette; an older bridge says nothing → no count.
  const [todo, setTodo] = useState<Record<string, number>>({});
  const [prs, setPrs] = useState<Record<string, string>>({});
  useEffect(() => {
    const ctl = new AbortController();
    fetchRecette(repo, ctl.signal).then(
      (r) => {
        const n: Record<string, number> = {};
        const u: Record<string, string> = {};
        for (const e of r.groups.flatMap((g) => g.entries)) if (e.prUrl) u[e.cardId] ??= e.prUrl;
        setPrs(u);
        for (const e of r.groups.flatMap((g) => g.entries)) if (e.state === "todo" && !e.aside) n[e.cardId] = (n[e.cardId] ?? 0) + 1;
        setTodo(n);
      },
      () => {},
    );
    return () => ctl.abort();
  }, [repo]);

  const inLot = new Set(section.lots.flatMap((l) => l.cards.map((c) => c.id)));
  const groups: { key: string; name: string; cards: CardView[]; pr?: string | null }[] = [
    ...section.lots.map((l, i) => ({ key: l.lot.id, name: l.lot.name || t("project.phaseView.lot", { n: i + 1 }), cards: l.cards, pr: l.lot.prUrl })),
    { key: "none", name: t("project.phaseView.noLot"), cards: section.steps.filter((s) => !inLot.has(s.id)), pr: null },
  ].filter((g) => g.cards.length > 0);

  return (
    <BottomSheet
      open
      onClose={onClose}
      title={section.title}
      footer={
        <Button variant="success" className="w-full" onClick={onValidate}>
          {t("project.validate")}
        </Button>
      }
    >
      <div className="flex flex-col gap-4 p-4" data-vaul-no-drag>
        {groups.map((g) => (
          <section key={g.key} aria-label={g.name} className="flex flex-col gap-1">
            <h3 className="text-sm font-semibold">{g.name}</h3>
            <ul className="flex flex-col">
              {g.cards.map((c) => (
                <li key={c.id} className="flex flex-col gap-0.5 py-1.5">
                  <span className="flex items-center gap-2">
                    <StatusSignal status={cardSignal(c.status)} decorative />
                    <Link to={cardPath(c.id)} className="min-w-0 flex-1 text-sm hover:underline">
                      {c.title}
                    </Link>
                  </span>
                  <span className="flex flex-wrap items-center gap-x-3 pl-6 text-xs text-muted-foreground">
                    <span>{CARD_STATUS_LABEL[c.status]}</span>
                    {(prs[c.id] ?? g.pr ?? c.prUrl) && (
                      <a href={prs[c.id] ?? g.pr ?? c.prUrl ?? undefined} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline">
                        {t("project.phaseView.pr")}
                        <ExternalLink className="size-3" aria-hidden="true" />
                      </a>
                    )}
                    {todo[c.id] > 0 && <span className="font-semibold text-status-blocked">{t("project.phaseView.tests", { count: todo[c.id] })}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </BottomSheet>
  );
}
