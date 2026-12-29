import { apiRequest } from "./api";
import type { HistoryChoice } from "./board";

// Joining a shared project (ADR 0093): the shapes of bridge/project-join.ts and its three calls.

export interface Access {
  state: "yes" | "no" | "unknown";
  kind?: string;
  reason?: string;
}

export interface JoinPreview {
  code: { address: string; access: Access; visibility: string };
  board: { address: string; separate: boolean; access: Access; found: boolean | null; visibility: string };
  clone: { path: string; shared: boolean; needsHistory: boolean; sharedOn: string | null } | null;
  folder: { path: string; known: boolean } | null;
  identity: { name: string | null; email: string | null };
}

export interface JoinStep {
  id: "clone" | "project" | "backup" | "board";
  state: "pending" | "running" | "done" | "failed";
  kind?: string;
  reason?: string;
}

export interface JoinRequest {
  invitation: string;
  path?: string;
  confirmFolder?: boolean;
  share: boolean;
  acceptPublic?: boolean;
  history?: HistoryChoice;
}

export interface JoinJob {
  state: "running" | "done" | "failed";
  path: string;
  request: JoinRequest;
  steps: JoinStep[];
}

/** The path of the finished or failed join already dealt with: it no longer takes « Add a project » over. */
export const JOIN_SEEN = "herdwise:join-seen";

const post = <T,>(path: string, body: unknown) => apiRequest<T>(path, { method: "POST", body: JSON.stringify(body) });

export const checkJoin = (invitation: string) => post<JoinPreview>("/api/projects/join/check", { invitation });
export const acceptJoin = (request: JoinRequest) => post<{ job: JoinJob }>("/api/projects/join", request).then((r) => r.job);
export const fetchJoin = (signal?: AbortSignal) => apiRequest<{ job: JoinJob | null }>("/api/projects/join", { signal }).then((r) => r.job);
