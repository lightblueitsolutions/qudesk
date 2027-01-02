import "server-only";

import type { ActivityFilterValues, AiActivityRow, AiConnectionRow } from "@/lib/ai/view";
import { rpc } from "@/lib/server/rpc";
import { dayBounds, realDate } from "@/lib/time/days";

/** Reads for the AI connector screens (LBIT v6.1 §22). The database checks every permission. */

export interface MyAiState {
  user_name: string; username: string; role_name: string; organisation: string;
  user_on: boolean; refusal: string | null;
  connections: AiConnectionRow[];
}

const uuid = (v: string | undefined) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null);

export async function myAiState() {
  return rpc<MyAiState>("my_ai_state");
}

/** Why the {organisation} cannot have it ("plan", "not_open"), or null when it can. A failed read counts as "can": the database refuses anyway. */
export async function aiWithheld(): Promise<string | null> {
  const r = await rpc<string | null>("ai_offer");
  return r.ok ? r.data : null;
}

export async function aiConnections() {
  return rpc<AiConnectionRow[]>("ai_connections_list");
}

/** How many lines of AI Activity a page shows. One more is read, so that the page can say there are others. */
export const AI_ACTIVITY_SHOWN = 200;

/** `from` and `to` are days on the clock of `timeZone`, as the times in the list are. */
export async function aiActivity(all: boolean, f: ActivityFilterValues, timeZone: string, limit = AI_ACTIVITY_SHOWN + 1, offset = 0) {
  const { from, until } = dayBounds(f.from, f.to, timeZone);
  return rpc<AiActivityRow[]>("ai_activity", {
    p_all: all, p_user: all ? uuid(f.user) : null, p_role: all ? uuid(f.role) : null, p_ai_app: f.ai_app?.slice(0, 80) || null,
    p_from: from ?? null, p_to: until ? new Date(Date.parse(until) - 1).toISOString().replace("Z", "999Z") : null, p_kind: f.kind === "viewed" || f.kind === "changed" ? f.kind : null,
    p_limit: limit, p_offset: offset,
  });
}

/** Every line that fits the filters: the database gives 500 at a time. A line written meanwhile moves the others on, so each is taken once. */
export async function allAiActivity(f: ActivityFilterValues, timeZone: string) {
  const seen = new Map<string, AiActivityRow>();
  for (let offset = 0; ; offset += 500) {
    const res = await aiActivity(true, f, timeZone, 500, offset);
    if (!res.ok) return res;
    for (const r of res.data) seen.set(String(r.id), r);
    if (res.data.length < 500) return { ok: true as const, data: [...seen.values()] };
  }
}

export function filtersFrom(sp: Record<string, string | string[] | undefined>): ActivityFilterValues {
  const one = (k: string) => { const v = sp[k]; return ((Array.isArray(v) ? v[0] : v) ?? "").slice(0, 80) || undefined; };
  return { ai_app: one("ai_app"), from: realDate(one("from")), to: realDate(one("to")), kind: one("kind"), user: one("user"), role: one("role") };
}
