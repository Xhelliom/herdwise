import { KeptMcpSettings } from "@/components/kept-mcp-settings";
import { RepoFlow } from "@/components/repo-flow";
import { RepoModelSettings } from "@/components/repo-model-settings";
import { useFlows } from "@/hooks/use-flows";

// « Agents du projet » of the project's settings: who works here, and how.
export function ProjectAgentsSettings({ repo }: { repo: string }) {
  const { flows } = useFlows();
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border bg-card shadow-(--shadow-2) p-3.5 text-sm">
      <RepoModelSettings repo={repo} />
      <KeptMcpSettings repo={repo} />
      <RepoFlow repo={repo} flows={flows} />
    </div>
  );
}
