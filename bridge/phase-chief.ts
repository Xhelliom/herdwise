// A phase's chief — ADR 0087. One Claude agent that keeps its context on ONE phase, under the repo's
// orchestrator: it cuts the phase into cards and planned lots, follows them, unblocks. It launches
// nothing (the routes refuse it) and has one right an ordinary agent pane lacks: waking the orchestrator again (mention-wake.ts). Its first name and its note are durable (table
// `phase_chief`); whether it lives is read off the snapshot, by its pane's label.

import type { AgentAdapter } from "./adapters.ts";
import { agentNameFor, launchAgent, promptAndConfirm, trustFolder } from "./cards.ts";
import type { Config } from "./config.ts";
import type { BoardDb, Phase, PhaseChief } from "./db.ts";
import { boardTab, type Mux } from "./mux/mux.ts";
import { orchestratorModelArgs, spaceLabel } from "./orchestrator.ts";
import { samePath } from "./paths.ts";
import { priorConversation } from "./resume-lost.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import type { TranscriptSource } from "./transcript.ts";
import type { AgentStatus, AgentView } from "./types.ts";

/** Chiefs alive at once in one repo. */
export const MAX_CHIEFS = 3;

export const CHIEF_NAMES = [
  "Achille", "Agathe", "Basile", "Camille", "Colette", "Élise", "Félix", "Gaspard", "Hugo", "Inès",
  "Jeanne", "Léon", "Louise", "Manon", "Margot", "Marius", "Octave", "Suzanne", "Théo", "Victor",
];

/** Its pane's label: what a restarted bridge recognises it by. */
export const chiefLabel = (name: string, phaseId: string): string => `chef-${name}-${phaseId.slice(0, 8)}`;
/** Its start prompt's opening words: what tells its conversation from the orchestrator's, in the same folder. By id: a phase gets renamed. */
export const chiefMarker = (phaseId: string): string => `Tu es chef de phase (phase ${phaseId})`;
/** Herdr agent names are globally unique, hence the phase and not the first name alone. */
export const chiefAgentName = (phaseId: string): string => agentNameFor(`chef-${phaseId.slice(0, 13)}`);

export type ChiefDb = Pick<BoardDb, "getPhase" | "getPhaseChief" | "listPhaseChiefs">;
type Labelled = Pick<AgentView, "workspaceId" | "workspaceLabel" | "paneLabel" | "cwd">;

const isChiefPane = (a: Labelled, c: PhaseChief, phase: Pick<Phase, "repoPath">) => spaceLabel(a) === chiefLabel(c.name, c.phaseId) && samePath(a.cwd, phase.repoPath);

/** The phase this pane is the chief of, with its name; null for any other pane. */
export function chiefOfPane(db: ChiefDb, a: Labelled): { name: string; phase: Phase } | null {
  if (!spaceLabel(a)?.startsWith("chef-")) return null;
  for (const c of db.listPhaseChiefs()) {
    const phase = db.getPhase(c.phaseId);
    if (phase && isChiefPane(a, c, phase)) return { name: c.name, phase };
  }
  return null;
}

/** The status the notifications hear: a chief reports to the orchestrator, so its end of turn is a mere `idle` — which still clears its question. */
export const heardStatus = (db: ChiefDb, a: AgentView, to: AgentStatus): AgentStatus => (to === "done" && chiefOfPane(db, a) ? "idle" : to);

/** Mark the panes that are a phase's chief with its first name and its phase's, for the lists that name agents. */
export function withChiefs(panes: AgentView[], db: ChiefDb): AgentView[] {
  return panes.map((p) => {
    const c = chiefOfPane(db, p);
    return c ? { ...p, chief: { name: c.name, phase: c.phase.name } } : p;
  });
}

/** The phase's live chief, or null. */
export function findChief(snap: EngineSnapshot, db: ChiefDb, phase: Pick<Phase, "id" | "repoPath">): string | null {
  const c = db.getPhaseChief(phase.id);
  return (c && snap.agents.find((a) => isChiefPane(a, c, phase))?.paneId) ?? null;
}

/** What `GET /api/phases` says of a phase's chief: null when none was ever started; `alive: null` when the herd can't be read. */
export function chiefView(snap: () => EngineSnapshot, db: ChiefDb, phase: Phase): { name: string; paneId: string | null; alive: boolean | null } | null {
  const c = db.getPhaseChief(phase.id);
  if (!c) return null;
  const s = snap();
  if (s.bridge === "disconnected") return { name: c.name, paneId: null, alive: null };
  const paneId = findChief(s, db, phase);
  return { name: c.name, paneId, alive: paneId !== null };
}

/** What the chief is told when it starts. Pure. */
export function chiefPrompt(phase: Pick<Phase, "id" | "name" | "goal" | "repoPath">, name: string, note: string): string {
  const thread = `/api/project/comments?repo=${encodeURIComponent(phase.repoPath)}`;
  return [
    `${chiefMarker(phase.id)} : tu t'appelles ${name}, et tu gardes le fil de la phase « ${phase.name} » du dépôt ${phase.repoPath} dans Herdwise.`,
    "",
    `Objectif de la phase : ${phase.goal.trim() || "(non écrit — demande-le à l'orchestrateur avant de découper)"}`,
    "",
    "Tu travailles sous l'orchestrateur du projet. L'opérateur ne parle qu'à lui : tu ne t'adresses jamais à l'opérateur,",
    "ni par notification, ni par question. Tu te sers du skill `herdwise` (curl sur le bridge, header",
    "`x-herdwise-pane: ${HERDR_PANE_ID:-$HC_TERMINAL_ID}` sur chaque appel).",
    "",
    "Ce que tu fais, pour CETTE phase seulement :",
    `- découper : des cartes, et des lots planifiés (POST /api/runs avec "planned":true et "phaseId":"${phase.id}") ;`,
    "- suivre : l'état de ses cartes et de ses lots, lu dans le board, jamais supposé ;",
    "- débloquer : répondre à un agent arrêté, préciser une carte, revoir un découpage.",
    "",
    "Ce que tu ne fais pas :",
    "- coder, ni modifier un fichier du dépôt ;",
    "- lancer un lot ou le reprendre, le bridge te le refuse : tu dis qu'il est prêt ;",
    "- valider la phase, ni toucher aux autres phases.",
    "",
    `Tes retours, dans la discussion du projet (POST ${thread} {"text":"…"}), une à trois phrases, un seul fait par message,`,
    "et l'un de ces trois débuts, sans rien d'autre au fil :",
    "- « Fait : … » — un résultat acquis ;",
    "- « Bloqué : … » — ce qui t'arrête et ce qu'il faudrait, avec `@orchestrateur` ;",
    "- « À décider : … » — la question et ton avis, avec `@orchestrateur`. S'il s'agit d'un lot proposé : vérifie dans le code que la situation visée peut vraiment se produire à l'usage, puis dis en une phrase (comptée dans les une à trois) ce que l'utilisateur verra ou pourra faire de différent ; si rien n'est visible (préparation, socle, correctif interne), dis-le franchement et donne la raison de le faire quand même.",
    "",
    `Ta note de mémoire (PUT /api/phases/${phase.id}/chief/memory {"note":"…"}, 4000 caractères au plus) : où en est la phase, ce qui est`,
    "écarté, la suite. Mets-la à jour à chaque jalon : c'est tout ce que lira la prochaine conversation qui portera ton nom.",
    "",
    ...(note.trim() ? ["Ta note actuelle, écrite par toi :", "<<<", note.trim(), ">>>"] : ["Ta note est vide : c'est ton premier démarrage sur cette phase."]),
    "",
    "Commence par lire la phase, ses lots et ses cartes, puis la discussion du projet.",
  ].join("\n");
}

export interface ChiefDeps {
  db: BoardDb;
  herdr: Mux;
  cfg: Config;
  snapshot: () => EngineSnapshot;
  adapters?: Record<string, AgentAdapter>;
  transcripts?: TranscriptSource;
  wait?: (ms: number) => Promise<void>;
}

export type ChiefStart = { ok: true; paneId: string; name: string; started: boolean } | { ok: false; why: string };

/** Starts in flight, by phase: two taps make one agent, and each holds its place under {@link MAX_CHIEFS}. */
const inflight = new Map<string, Promise<ChiefStart>>();

/** Find or start the chief of an open phase. The caller has checked who asks, the phase and that the herd is readable. */
export function startChief(deps: ChiefDeps, phase: Phase): Promise<ChiefStart> {
  const going = inflight.get(phase.id);
  if (going) return going;
  // No await before `inflight.set`: the count and the name drawn hold against a start asked at the same instant.
  const { db } = deps;
  const snap = deps.snapshot();
  const live = findChief(snap, db, phase);
  if (live) return Promise.resolve({ ok: true, paneId: live, name: db.getPhaseChief(phase.id)!.name, started: false });

  const others = db.listPhases(phase.repoPath).filter((p) => p.id !== phase.id);
  const alive = new Set(others.filter((p) => inflight.has(p.id) || findChief(snap, db, p)).map((p) => p.id));
  if (alive.size >= MAX_CHIEFS) return Promise.resolve({ ok: false, why: `${MAX_CHIEFS} chefs de phase vivent déjà sur ce dépôt : ferme-en un avant d'en démarrer un autre` });

  // An open phase keeps its name even while its chief sleeps; a validated one gives it back with its terminal.
  const taken = new Set(others.filter((p) => p.closedAt === null || alive.has(p.id)).flatMap((p) => db.getPhaseChief(p.id)?.name ?? []));
  let name = db.getPhaseChief(phase.id)?.name;
  if (!name || taken.has(name)) {
    name = drawName(taken);
    db.setPhaseChiefName(phase.id, name);
  }
  const start = launch(deps, phase, name, snap).finally(() => inflight.delete(phase.id));
  inflight.set(phase.id, start);
  return start;
}

/** A free first name at random; past the list's end, « Margot 2 ». */
function drawName(taken: ReadonlySet<string>): string {
  for (let round = 1; ; round++) {
    const free = CHIEF_NAMES.map((n) => (round === 1 ? n : `${n} ${round}`)).filter((n) => !taken.has(n));
    if (free.length) return free[Math.floor(Math.random() * free.length)]!;
  }
}

async function launch(deps: ChiefDeps, phase: Phase, name: string, snap: EngineSnapshot): Promise<ChiefStart> {
  const { db, herdr, cfg, wait } = deps;
  const { repoPath } = phase;
  const label = chiefLabel(name, phase.id);
  // The bare shell a failed launch or a lost agent left, rather than another next to it.
  const shell = snap.shellPanes.find((p) => spaceLabel(p) === label && samePath(p.cwd, repoPath))?.paneId;
  const paneId = shell ?? (await herdr.createWorkspace({ cwd: repoPath, label, show: boardTab(`chef-${phase.id.slice(0, 8)}`, repoPath, `${name}, chef de phase`) })).paneId;
  const kind = cfg.boardCopilotKind || cfg.boardAgentKind;
  if (kind === "claude") trustFolder(repoPath);
  const prior = kind === "claude" && deps.transcripts ? await priorConversation(deps.transcripts, repoPath, chiefMarker(phase.id)) : null;
  const args = orchestratorModelArgs(db, repoPath, kind, deps.adapters);
  await launchAgent(herdr, paneId, kind, chiefAgentName(phase.id), wait, prior ? [...args, "--resume", prior] : args);
  if (!prior && !(await promptAndConfirm(herdr, paneId, chiefPrompt(phase, name, db.getPhaseChief(phase.id)?.note ?? ""), wait, { firstAfterLaunch: true })))
    throw new Error(`${name} a démarré mais n'a pas pris sa consigne : ferme son terminal (${paneId}), puis redémarre-le`);
  console.log(`[phase-chief] ${name} ${prior ? `resumed ${prior}` : "ready"} in ${paneId} (${repoPath}, phase ${phase.id})`);
  return { ok: true, paneId, name, started: true };
}
