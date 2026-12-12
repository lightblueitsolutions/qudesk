import { describeUserAgent } from "@/lib/format/user-agent";
import type { SessionView } from "@/components/sessions/session-list";

/** One row of my_sessions / list_sessions (v6.1 §5.5). */
export interface SessionRow {
  id: string; user_id: string; user_name: string | null; username: string | null;
  user_agent: string | null; ip: string | null; place: string | null;
  signed_in_at: string; last_active_at: string; current: boolean;
}

/** Formats database rows for the session list, in the viewer's time zone. */
export function toSessionViews(rows: SessionRow[] | null | undefined, timeZone: string): SessionView[] {
  const when = (iso: string) => new Intl.DateTimeFormat("en-IN", {
    day: "2-digit", month: "short", hour: "numeric", minute: "2-digit", timeZone,
  }).format(new Date(iso));
  return (rows ?? []).map((r) => ({
    id: r.id, userId: r.user_id, userName: r.user_name || r.username || "",
    device: describeUserAgent(r.user_agent), place: r.place || "Unknown", ip: r.ip || "Unknown",
    signedIn: when(r.signed_in_at), lastActive: when(r.last_active_at), current: !!r.current,
  }));
}
