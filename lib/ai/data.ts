import "server-only";

import type { ActivityFilterValues, AiActivityRow, AiConnectionRow } from "@/lib/ai/view";
import { rpc } from "@/lib/server/rpc";

/** Reads for the AI connector screens (LBIT v6.1 §22). The database checks every permission. */

export interface MyAiState {
  user_name: string; username: string; role_name: string; organisation: string;
  tenant_on: boolean; plan_ok: boolean; role_ok: boolean; user_on: boolean; refusal: string | null;
  connections: AiConnectionRow[];
}

const day = (v: string | undefined, end = false) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T${end ? "23:59:59" : "00:00:00"}Z` : null);
const uuid = (v: string | undefined) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null);

export async function myAiState() {
  return rpc<MyAiState>("my_ai_state");
}

export async function aiAssistantSettings() {
  return rpc<{ on: boolean; plan_ok: boolean }>("ai_assistant_settings");
}

export async function aiConnections() {
  return rpc<AiConnectionRow[]>("ai_connections_list");
}

/** How many lines of AI Activity a page shows. One more is read, so that the page can say there are others. */
export const AI_ACTIVITY_SHOWN = 200;

export async function aiActivity(all: boolean, f: ActivityFilterValues, limit = AI_ACTIVITY_SHOWN + 1) {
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
