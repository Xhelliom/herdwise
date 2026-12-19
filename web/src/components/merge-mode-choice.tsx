import { useT } from "@/i18n";
import type { MergePolicy } from "@/lib/board";

type Mode = NonNullable<MergePolicy["mergeMode"]>;

/** « Merge: automatic | after review » (ADR 0084), and what it means for someone alone on the project. */
export function MergeModeChoice({ mode, onChange }: { mode: Mode; onChange: (mode: Mode) => void }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-1">
      <div role="radiogroup" aria-label={t("project.merge")} className="flex flex-wrap gap-x-5">
        {(["auto", "review"] as const).map((m) => (
          <label key={m} className="flex min-h-10 items-center gap-2">
            <input type="radio" name="merge-mode" className="size-5 shrink-0 accent-primary" checked={mode === m} onChange={() => onChange(m)} />
            <span>{t(`project.mergeMode.${m}`)}</span>
          </label>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{t(`project.mergeMode.${mode}Hint`)}</p>
      {mode === "review" && <p className="text-xs text-muted-foreground">{t("project.mergeMode.alone")}</p>}
    </div>
  );
}
