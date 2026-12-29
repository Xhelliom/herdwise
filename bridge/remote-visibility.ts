// Who can read what a shared board pushes: asked of GitHub when the operator looks at the setting or
// turns it on, never on a tick. Anything not readable is « unknown », never guessed.

import { normalizeRemote, runGh, runGit, type GitRunner } from "./git.ts";

export type Visibility = "public" | "private" | "unknown";

/** One address, before there is a clone (joining a project). */
export async function addressVisibility(url: string, cwd: string, gh: GitRunner = runGh): Promise<Visibility> {
  try {
    const slug = normalizeRemote(url);
    if (!slug?.startsWith("github.com/")) return "unknown";
    const r = await gh(["repo", "view", slug, "--json", "visibility"], cwd);
    const v = r.ok ? (JSON.parse(r.stdout) as { visibility?: unknown }).visibility : null;
    return v === "PUBLIC" ? "public" : v === "PRIVATE" || v === "INTERNAL" ? "private" : "unknown";
  } catch {
    return "unknown";
  }
}

/** The journal goes to the push URLs, so those are asked about; one public is enough. */
export async function remoteVisibility(repo: string, remote: string, git: GitRunner = runGit, gh: GitRunner = runGh): Promise<Visibility> {
  try {
    const urls = await git(["remote", "get-url", "--push", "--all", remote], repo);
    const all = await Promise.all(
      (urls.ok ? urls.stdout.split("\n").filter((l) => l.trim()) : []).map((url) => addressVisibility(url, repo, gh)),
    );
    if (all.includes("public")) return "public";
    return all.length > 0 && all.every((v) => v === "private") ? "private" : "unknown";
  } catch {
    return "unknown";
  }
}

/** Swapped by the route's test: no test asks GitHub. */
export const visibilityProbe = { ask: remoteVisibility, address: addressVisibility };

export const PUBLIC_REFUSAL =
  "this remote is public: the board's cards, reports, comments and git e-mail addresses would be public too — share to a private remote, or agree explicitly (acceptPublic)";

export const PLAN_PUBLIC_REFUSAL =
  "the board is kept out of the code's repository, which is public or of unknown visibility: the plan PR would show its roadmap, decisions and reports there — agree explicitly (acceptPublic)";
