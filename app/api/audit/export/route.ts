import { NextResponse, type NextRequest } from "next/server";
import { auditFilters } from "@/lib/admin/audit-filters";
import { loadShell } from "@/lib/context/shell";
import { csvFile } from "@/lib/format/csv";
import { createT } from "@/lib/labels/format";
import { messageFor } from "@/lib/server/errors";
import { rpc } from "@/lib/server/rpc";
import { TROUBLE_TITLE } from "@/lib/server/trouble";
import { dayBounds } from "@/lib/time/days";

interface Line { created_at: string; actor_display_name: string | null; actor_kind: string; action: string; resource_type: string; resource_id: string | null; location_id: string | null; ip_address: string | null; diff: unknown }

/**
 * The Audit Trail as a file (07 §3.8): the lines the page shows with these filters, all of them. The database checks
 * audit.export, leaves out other {location_plural} and writes the export itself into the trail. No line holds a visitor's name or mobile.
 */
export async function GET(req: NextRequest) {
  const shell = await loadShell();
  if (shell.kind === "unavailable") return new NextResponse(TROUBLE_TITLE, { status: 503 });
  if (shell.kind !== "tenant") return new NextResponse("Not signed in", { status: 401 });
  const ctx = shell.ctx;
  const t = createT(ctx.labels);
  const filters = auditFilters((k) => req.nextUrl.searchParams.get(k));
  const bounds = dayBounds(filters.from, filters.to, ctx.clock.timeZone);
  const r = await rpc<{ rows: Line[] }>("audit_export", { p_filters: { ...filters, from: bounds.from, to: bounds.until } });
  if (!r.ok) return new NextResponse(t(messageFor(r.code)), { status: r.code === "forbidden" ? 403 : 400, headers: { "content-type": "text/plain; charset=utf-8" } });
  const place = new Map(ctx.locations.map((l) => [l.id, l.code]));
  return new NextResponse(csvFile([
    ["Date and time (UTC)", "Who", "Kind of account", "Action", "Record type", "Record id", t("{Location}"), "IP address", "Changes"],
    ...r.data.rows.map((a) => [a.created_at, a.actor_display_name, a.actor_kind, a.action, a.resource_type, a.resource_id, a.location_id ? place.get(a.location_id) : "", a.ip_address, JSON.stringify(a.diff)]),
  ]), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="audit-trail-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
}
