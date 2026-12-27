import type { TypicalSource } from "@/lib/derivations/calling";
import "server-only";

import { cache } from "react";
import type { ReportData } from "@/lib/reports/catalogue";
import { rpc, type RpcResult } from "@/lib/server/rpc";
import { allRows } from "@/lib/supabase/all-rows";
import { supabaseServer } from "@/lib/supabase/server";
import type { CentralData, CentralPeriod } from "@/lib/derivations/central";

/** Reads for Reports, Today and the live view (08 phase 9). Each is one database function. */

export function runReport(report: string, p: Record<string, unknown>): Promise<RpcResult<ReportData>> {
  return rpc<ReportData>("report_run", { p_report: report, p });
}

export const reportProviders = cache(async (): Promise<{ id: string; name: string }[]> => {
  const db = await supabaseServer();
  return allRows<{ id: string; name: string }>((a, b) => db.from("providers").select("id, name").is("deleted_at", null).order("name").order("id").range(a, b));
});

export interface TodayProvider {
  provider_id: string; provider: string; counter: string | null; served: number; waiting: number;
  median_min: number | null; mean_min: number | null; median_30d_min: number | null; target_min: number;
  serving: boolean; typical_min: number; typical_source: TypicalSource; ends_at: string; projected_finish: string | null; over_minutes: number;
}
export interface TodayOnward { provider_id: string; provider: string; served: number; any: number; any_pct: number | null; targets: Record<string, { n: number; pct: number }> }
export interface TodaySummary {
  date: string; now: string; time_zone: string;
  visits: number; visits_last_week: number; served: number; waiting: number; most_waiting: { provider: string; n: number } | null;
  median_wait_min: number | null; mean_wait_min: number | null; p90_wait_min: number | null;
  capture_pct: number | null; capture_pct_4w: number | null; walked_out: number; walked_out_longest_min: number | null;
  providers: TodayProvider[];
  /** Check-ins per clock hour. `actual` and `expected` are about the same people; `others` came for somebody without a forecast, or only for a job. */
  hours: { start: string; actual: number; others: number; expected: number | null }[];
  halls: { hall_id: string; hall: string; seats: number | null; now: number; peak: number }[];
  flags: { user_id: string; user: string; counter: string | null; n: number; kinds: Record<string, number> }[];
  prompts: { at: string; prompt: string }[];
  onward: TodayOnward[];
  targets: { id: string; name: string; kind: string }[];
}
export function todaySummary(locationId: string): Promise<RpcResult<TodaySummary>> {
  return rpc<TodaySummary>("today_summary", { p_location_id: locationId });
}

export interface LiveProvider {
  provider_id: string; provider: string; shift_id: string; counter: string | null; starts_at: string; ends_at: string;
  waiting: number; median_min: number | null; typical_source: TypicalSource; projected_wait_min: number | null; projected_finish: string | null; over_minutes: number;
  tv: "online" | "offline" | null;
}
export interface LiveEvent { id: string; at: string; kind: string; token: string | null; counter: string | null; by: string | null; provider: string | null; undone: boolean; correctable: boolean }
export interface LiveView {
  now: string; date: string; time_zone: string;
  checkins: number; waiting: number; in_service: number; pipeline_open: number; pipeline_ready: number;
  tvs_online: number; tvs: number; last_heartbeat: string | null; prompts: number;
  halls: { hall_id: string; hall: string; seats: number | null; occupied: number }[];
  providers: LiveProvider[];
  events: LiveEvent[];
}
export function liveView(locationId: string): Promise<RpcResult<LiveView>> {
  return rpc<LiveView>("live_view", { p_location_id: locationId });
}

/** Central dashboard (D-0230): every location the user can see, one period, one call. */
export async function centralDashboard(period: CentralPeriod): Promise<RpcResult<CentralData>> {
  type Page = CentralData & { total: number; next: number | null };
  const end = Date.now() + 25_000;
  // The database answers 50 locations at a time, or fewer when it is slow, and says where to go on (D-0327): read until nobody
  // is left. When a location came or went meanwhile the places have moved: read once more from the start.
  for (let attempt = 1; attempt <= 3; attempt++) {
    const all: CentralData["locations"] = [];
    let total: number | null = null;
    for (let offset = 0; ;) {
      if (Date.now() > end) return { ok: false, code: "unreachable" };
      const r = await rpc<Page>("central_dashboard", { p_period: period, p_offset: offset });
      if (!r.ok) return r;
      total ??= r.data.total;
      if (r.data.total !== total) break;
      all.push(...r.data.locations);
      if (r.data.next === null) return { ok: true, data: { ...r.data, locations: all } };
      if (r.data.next <= offset) return { ok: false, code: "unexpected" };
      offset = r.data.next;
    }
  }
  return { ok: false, code: "unexpected" };
}
