import "server-only";

import type { ActivityFilterValues, AiActivityRow, AiConnectionRow } from "@/lib/ai/view";
import { rpc } from "@/lib/server/rpc";

/** Reads for the AI connector screens (LBIT v6.1 §22). The database checks every permission. */

export interface MyAiState {
  user_name: string; username: string; role_name: string; organisation: string;
  plan_ok: boolean; role_ok: boolean; user_on: boolean; refusal: string | null;
  connections: AiConnectionRow[];
}

const day = (v: string | undefined, end = false) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T${end ? "23:59:59" : "00:00:00"}Z` : null);
const uuid = (v: string | undefined) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null);

export async function myAiState() {
  return rpc<MyAiState>("my_ai_state");
}

/** Whether the organisation's plan includes AI assistant access (the Role Master tick locks when it does not). */
export async function aiPlanAllows() {
  return rpc<boolean>("ai_plan_allows");
}

export async function aiConnections() {
  return rpc<AiConnectionRow[]>("ai_connections_list");
}

export async function aiActivity(all: boolean, f: ActivityFilterValues, limit = 200) {
  return rpc<AiActivityRow[]>("ai_activity", {
    p_all: all, p_user: all ? uuid(f.user) : null, p_role: all ? uuid(f.role) : null, p_ai_app: f.ai_app?.slice(0, 80) || null,
    p_from: day(f.from), p_to: day(f.to, true), p_kind: f.kind === "viewed" || f.kind === "changed" ? f.kind : null,
    p_limit: limit, p_offset: 0,
  });
}

export function filtersFrom(sp: Record<string, string | string[] | undefined>): ActivityFilterValues {
  const one = (k: string) => { const v = sp[k]; return ((Array.isArray(v) ? v[0] : v) ?? "").slice(0, 80) || undefined; };
  return { ai_app: one("ai_app"), from: one("from"), to: one("to"), kind: one("kind"), user: one("user"), role: one("role") };
}
