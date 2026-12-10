import type { ReactNode } from "react";

import { SectionLabel } from "@/components/ui/section-label";

export function SettingsHeading({ children }: { children: ReactNode }) {
  return (
    <h2 className="mb-2">
      <SectionLabel className="uppercase">{children}</SectionLabel>
    </h2>
  );
}
