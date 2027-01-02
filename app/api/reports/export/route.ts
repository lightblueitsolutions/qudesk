import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { loadShell } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { columnsFor, reportById, rowsFor, toCsv, isTotalRow } from "@/lib/reports/catalogue";
import { yearStartOf } from "@/lib/regions/financial-year";
import { parseFilters, toRunParams } from "@/lib/reports/params";
import { rpc } from "@/lib/server/rpc";
import { TROUBLE_TITLE } from "@/lib/server/trouble";
import { businessDate } from "@/lib/time/clock";
import { runReport } from "@/lib/reports/data";

/**
 * CSV export of one report table (04 5.1 Exports). The same filters as the screen; the
 * database checks reports.export and audits the export before the file is returned.
 * Reports carry no mobile numbers, and the audit row holds the filters and a row count only.
 */
export async function GET(req: NextRequest) {
  const shell = await loadShell();
  if (shell.kind === "unavailable") return new NextResponse(TROUBLE_TITLE, { status: 503 });
  if (shell.kind !== "tenant") return new NextResponse("Not signed in", { status: 401 });
  const ctx = shell.ctx;
  const current = ctx.currentLocation;
  if (!current) return new NextResponse("location_forbidden", { status: 400 });
  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const def = reportById(sp.report ?? "");
  if (!def) return new NextResponse("Unknown report", { status: 404 });
  const f = parseFilters(sp, def);
  const p = toRunParams(f, ctx.locations, current.id, { today: businessDate(new Date(), current.timeZone, current.dayStartHour), start: yearStartOf(ctx.organisation) });
  const res = await runReport(def.id, p);
  if (!res.ok) return new NextResponse(res.code, { status: res.code === "forbidden" ? 403 : 400 });
  const cols = columnsFor(def, res.data, { grouped: p.group_by_location === true, split: f.split });
  const rows = rowsFor(def, res.data);
  const logged = await rpc("report_export_logged", { p_client_event_id: randomUUID(), p_report: def.id, p, p_rows: rows.length });
  if (!logged.ok) return new NextResponse(logged.code, { status: logged.code === "forbidden" ? 403 : 400 });
  const t = createT(ctx.labels);
  const csv = toCsv(cols.map((c) => t(c.label)), cols, rows.map((r) => (isTotalRow(r) ? { ...r, provider: t(String(r.provider)) } : r)));
  // A file can't say "Updating" as the page does, but its name can: some of its days are being counted again (D-0324).
  const name = `${def.id}-${res.data.from}-${res.data.to}${res.data.updating ? "-updating" : ""}.csv`;
  return new NextResponse(`﻿${csv}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
    },
  });
}
