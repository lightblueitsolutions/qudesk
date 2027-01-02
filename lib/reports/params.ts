/**
 * Report filters from the page's query string (ux-spec 10.14 filter bar). The same
 * parsing serves the page and the CSV export, so an export always matches the screen.
 */
import { financialYear } from "@/lib/regions/financial-year";
import { realDate } from "@/lib/time/days";
import type { ReportDef, Split } from "./catalogue";

export type Period = "today" | "7d" | "4w" | "3m" | "fy" | "lfy" | "custom";
export const PERIODS: { id: Period; label: string }[] = [
  { id: "today", label: "Today" }, { id: "7d", label: "7 days" }, { id: "4w", label: "4 weeks" }, { id: "3m", label: "3 months" },
  { id: "fy", label: "This financial year" }, { id: "lfy", label: "Last financial year" },
  { id: "custom", label: "Custom range" },
];

export interface ReportFilters {
  period: Period;
  from: string;
  to: string;
  /** "current", "all", or one location id. */
  scope: string;
  providerId: string;
  weekday: number | null;
  hourFrom: number | null;
  hourTo: number | null;
  group: boolean;
  split: Split;
}

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const int = (s: string, lo: number, hi: number) => (/^\d+$/.test(s) && +s >= lo && +s <= hi ? +s : null);

/** A filter the report cannot follow is not read, so the figures always match the filters on the screen. */
export function parseFilters(sp: Search, def: Pick<ReportDef, "splits" | "without">): ReportFilters {
  const period = (["today", "7d", "4w", "3m", "fy", "lfy", "custom"] as const).find((p) => p === one(sp.period)) ?? "4w";
  const split = (def.splits as string[]).includes(one(sp.split)) ? (one(sp.split) as Split) : "none";
  const scope = one(sp.loc);
  const hours = !def.without?.includes("hours");
  return {
    period,
    from: realDate(one(sp.from)) ?? "",
    to: realDate(one(sp.to)) ?? "",
    scope: scope === "all" || UUID.test(scope) ? scope : "current",
    providerId: !def.without?.includes("provider") && UUID.test(one(sp.provider)) ? one(sp.provider) : "",
    weekday: int(one(sp.weekday), 1, 7),
    hourFrom: hours ? int(one(sp.hfrom), 0, 23) : null,
    hourTo: hours ? int(one(sp.hto), 0, 23) : null,
    group: one(sp.group) === "1",
    split,
  };
}

/** The `p` argument of report_run, limited to the caller's locations. `year`: today's business date there, and the month the financial year starts. */
export function toRunParams(f: ReportFilters, locations: { id: string }[], currentId: string | null, year: { today: string; start: number }): Record<string, unknown> {
  const ids = f.scope === "all" ? locations.map((l) => l.id)
    : f.scope !== "current" && locations.some((l) => l.id === f.scope) ? [f.scope]
      : currentId ? [currentId] : [];
  const p: Record<string, unknown> = { location_ids: ids, split: f.split, group_by_location: f.group && ids.length > 1 };
  if (f.period === "custom" && f.from && f.to) Object.assign(p, { from: f.from, to: f.to });
  else if (f.period === "fy" || f.period === "lfy") Object.assign(p, financialYear(year.today, year.start, f.period === "lfy" ? 1 : 0));
  else p.period = f.period === "custom" ? "4w" : f.period;
  if (f.providerId) p.provider_id = f.providerId;
  if (f.weekday) p.weekdays = [f.weekday];
  if (f.hourFrom !== null || f.hourTo !== null) {
    const a = f.hourFrom ?? 0;
    const b = f.hourTo ?? 23;
    // 22:00 to 02:00 runs over midnight.
    p.hours = Array.from({ length: ((b - a + 24) % 24) + 1 }, (_, i) => (a + i) % 24);
  }
  return p;
}

/** The query string for the same filters (sub-nav links and the export link keep them). */
export function toQuery(f: ReportFilters): string {
  const q = new URLSearchParams();
  q.set("period", f.period);
  if (f.period === "custom") { if (f.from) q.set("from", f.from); if (f.to) q.set("to", f.to); }
  if (f.scope !== "current") q.set("loc", f.scope);
  if (f.providerId) q.set("provider", f.providerId);
  if (f.weekday) q.set("weekday", String(f.weekday));
  if (f.hourFrom !== null) q.set("hfrom", String(f.hourFrom));
  if (f.hourTo !== null) q.set("hto", String(f.hourTo));
  if (f.group) q.set("group", "1");
  if (f.split !== "none") q.set("split", f.split);
  return q.toString();
}
