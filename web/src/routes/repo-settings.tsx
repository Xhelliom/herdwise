import { useEffect, type ReactNode } from "react";
import { useLocation, useSearchParams } from "react-router";

import { AppHeader } from "@/components/app-header";
import { AutonomySettings } from "@/components/autonomy-settings";
import { BoardTabs, RepoTitle } from "@/components/board-tabs";
import { ProjectAgentsSettings } from "@/components/project-agents-settings";
import { ProjectMembers } from "@/components/project-members";
import { ProjectReviewSettings } from "@/components/project-review-settings";
import { RepoOffer } from "@/components/repo-offer";
import { calm } from "@/components/kpi";
import { ShareSettings } from "@/components/share-settings";
import { SectionLabel } from "@/components/ui/section-label";
import { useT } from "@/i18n";
import { AUTONOMY_SECTION, loadRepoScope } from "@/lib/board";
import { revealWhenRendered } from "@/lib/reveal";
import { setStatus } from "@/lib/status";

const Heading = ({ children }: { children: ReactNode }) => (
  <h2 className="-mb-2">
    <SectionLabel className="uppercase">{children}</SectionLabel>
  </h2>
);

// The settings of ONE repo, a tab of the board beside Open PRs. Always rendered, card or not: a repo
// with no card yet is exactly where sharing has to be switched on to join a colleague's board.
export function RepoSettingsRoute() {
  const t = useT();
  const repo = useSearchParams()[0].get("repo") ?? loadRepoScope();
  const { hash, key } = useLocation();
  // `#project-autonomy` (the orchestrator's link): scroll there once the block is rendered.
  useEffect(() => {
    if (!repo || hash !== `#${AUTONOMY_SECTION}`) return;
    return revealWhenRendered(
      AUTONOMY_SECTION,
      (el) => el.scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "start" }),
      () => setStatus(t("orch.autoMissing"), "error", null),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per arrival, not per render
  }, [key, hash, repo]);

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-screen-sm flex-1 flex-col lg:max-w-none">
      <AppHeader children={<RepoTitle />} />
      <BoardTabs />
      <h1 className="sr-only">{t("tabs.settings")}</h1>
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3 pb-24 lg:p-5">
        {/* Full-width scroll area like the other board pages; only the settings keep a reading width. */}
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
          {!repo ? (
            <p className="px-2 py-16 text-center text-sm text-muted-foreground">{t("settings.repo.pick")}</p>
          ) : (
            <>
              <Heading>{t("orch.auto")}</Heading>
              <AutonomySettings repo={repo} />
              <Heading>{t("project.sections.review")}</Heading>
              <ProjectReviewSettings repo={repo} />
              <Heading>{t("project.sections.agents")}</Heading>
              <ProjectAgentsSettings repo={repo} />
              <Heading>{t("project.sections.team")}</Heading>
              <ShareSettings repo={repo} />
              <ProjectMembers key={repo} repo={repo} />
              <RepoOffer repo={repo} />
            </>
          )}
        </div>
      </main>
    </div>
  );
}
