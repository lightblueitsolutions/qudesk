import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { loadShell } from "@/lib/context/shell";
import { allAiActivity, filtersFrom } from "@/lib/ai/data";
import { activityText } from "@/lib/ai/view";
import { rpc } from "@/lib/server/rpc";
import { TROUBLE_TITLE } from "@/lib/server/trouble";

/**
 * CSV export of the organisation's AI Activity (LBIT v6.1 §22.7), under the normal export
 * permission. Rows name staff and AI apps only; AI Activity never holds a visitor's name or
 * phone. The database checks ai_assistant.view and audit.export and audits the export.
 */
const cell = (v: unknown) => {
  const s = String(v ?? "");
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export async function GET(req: NextRequest) {
  const shell = await loadShell();
  if (shell.kind === "unavailable") return new NextResponse(TROUBLE_TITLE, { status: 503 });
  if (shell.kind !== "tenant") return new NextResponse("Not signed in", { status: 401 });
  const res = await allAiActivity(filtersFrom(Object.fromEntries(req.nextUrl.searchParams.entries())), shell.ctx.clock.timeZone);
  if (!res.ok) return new NextResponse(res.code, { status: res.code === "forbidden" ? 403 : 400 });
  const logged = await rpc("ai_activity_exported", { p_client_event_id: randomUUID(), p_rows: res.data.length });
  if (!logged.ok) return new NextResponse(logged.code, { status: logged.code === "forbidden" ? 403 : 400 });
  const lines = [
    ["Date and time (UTC)", "Name", "Role", "AI app", "Action", "Viewed or changed", "Record", "Result"].join(","),
    ...res.data.map((r) => [r.at, r.user_name, r.role_name, r.ai_app, activityText(r), r.changed ? "Changed" : "Viewed", r.link, r.result].map(cell).join(",")),
  ];
  return new NextResponse(`﻿${lines.join("\n")}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="ai-activity-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
}
