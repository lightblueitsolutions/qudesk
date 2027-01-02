import { realDate } from "@/lib/time/days";

/** `from` and `to` are days on the clock of the {location}, as the times in the list are. */
export interface AuditFilters { from?: string; to?: string; action?: string; resource_type?: string; resource_id?: string; actor_user_id?: string; about_user?: string; location_id?: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The filters of the audit trail from an address: the page and its file read them the same way. */
export function auditFilters(get: (name: string) => string | null | undefined): AuditFilters {
  const q = (name: string, max: number) => (get(name) ?? "").slice(0, max) || undefined;
  const id = (name: string) => { const v = get(name) ?? ""; return UUID.test(v) ? v : undefined; };
  return {
    from: realDate(q("from", 10) ?? ""), to: realDate(q("to", 10) ?? ""), action: q("action", 80), resource_type: q("resource_type", 40), resource_id: q("resource_id", 80),
    about_user: id("about_user"), actor_user_id: id("actor_user_id"), location_id: id("location_id"),
  };
}
