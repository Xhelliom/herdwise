import { apiRequest } from "./api";
import { fetchCardsSummary, fetchOrchestrator, fetchRepos } from "./board";

// The help drawer's welcome (the operator's first visit). Everything is READ — no state of its own, only
// the device's « already welcomed » flag. Shortcut: « phone » is the push row (a device registered for
// notifications), not a tailnet client — the bridge keeps no list of those; change it if it ever does.

const SEEN_KEY = "herdwise:help-welcomed";
export const welcomed = (): boolean => {
  try {
    return localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return true; // storage refused: never reopen on every load
  }
};
export const markWelcomed = (): void => {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
    /* nothing to remember it with */
  }
};

export interface FirstSteps {
  fresh: boolean;
  project: boolean;
  phone: boolean;
  orchestrator: boolean;
  /** The first project, where « Start » leads; null without one. */
  repo: string | null;
}

const HIDDEN_KEY = "herdwise:first-steps-hidden";
/** The home's « First steps » card, put away by the operator or because all three are done. */
export const stepsHidden = (): boolean => {
  try {
    return localStorage.getItem(HIDDEN_KEY) === "1";
  } catch {
    return true;
  }
};
export const hideSteps = (): void => {
  try {
    localStorage.setItem(HIDDEN_KEY, "1");
  } catch {
    /* nothing to remember it with */
  }
};
export const stepsDone = (s: FirstSteps): boolean => s.project && s.phone && s.orchestrator;

/** A fresh install has no card and no listed project. Null when the bridge can't be read. */
export async function readFirstSteps(): Promise<FirstSteps | null> {
  try {
    const [{ repos }, about] = await Promise.all([fetchRepos(), apiRequest<{ rows: { id: string; state: string }[] }>("/api/about").catch(() => ({ rows: [] }))]);
    const projects = repos.filter((r) => r.listed || r.source === "card").map((r) => r.path);
    const orch = await Promise.all(projects.map((p) => fetchOrchestrator(p).then((o) => !!o.paneId, () => false)));
    return {
      // Asked on every pane screen: the cards only when no project already answers.
      fresh: projects.length === 0 && (await fetchCardsSummary()).cards.length === 0,
      project: projects.length > 0,
      phone: about.rows.some((r) => r.id === "push" && r.state === "ok"),
      orchestrator: orch.some(Boolean),
      repo: projects[0] ?? null,
    };
  } catch {
    return null;
  }
}
