/**
 * The 16 reports (04 §5, ux-spec 10.14): their order, names, table columns, chart and the
 * metric note shown under each. Strings carry label placeholders and are resolved with
 * the tenant's words at render time. The figures come from `public.report_run`.
 */

import { csvCell } from "@/lib/format/csv";
import { formatCount } from "@/lib/format/number";
import { formatPlainDate, type DateFormat } from "@/lib/time/clock";

export type ColumnKind = "text" | "int" | "min" | "num" | "pct" | "pts" | "drift" | "hours" | "hour" | "weekday" | "date";

export interface Column {
  key: string;
  label: string;
  kind: ColumnKind;
  /** Values above the location's median for this column show as bad (report 2). */
  flagHigh?: boolean;
}

export type Row = Record<string, unknown>;

/** The line under the others that sums up what belongs to nobody. Some reports also have a column "total", a number: that is no such line. */
export const isTotalRow = (r: Row): boolean => r.total === true;

export interface ReportData {
  report: string;
  from: string;
  to: string;
  rows: Row[];
  /** Days of this period that were corrected and are not counted again yet (D-0324). */
  updating?: number;
  [extra: string]: unknown;
}

export type ChartDef =
  | { kind: "bars"; label: string; value: string; unit: ColumnKind; title: string }
  | { kind: "stacked"; label: string; parts: { key: string; label: string }[]; title: string }
  | { kind: "heatmap"; title: string };

export type Split = "none" | "day" | "weekday" | "hour";

export interface ReportDef {
  id: string;
  n: number;
  title: string;
  note: string;
  columns: Column[];
  splits: Split[];
  /** Filters this report has no figures for; the page does not offer them and the database refuses them. */
  without?: ("provider" | "hours")[];
  chart: ChartDef;
  /** Columns that depend on the data (report 1 has one per touchpoint and pipeline). */
  dynamicColumns?: (data: ReportData) => Column[];
  /** Turns the response into table rows (default: `data.rows`). */
  rows?: (data: ReportData) => Row[];
}

const LEAD_BUCKETS = ["", "Under 2 hours", "2 to 6 hours", "6 to 24 hours", "1 to 2 days", "2 to 7 days", "7 to 30 days", "30 days or more"];

const providerCol: Column = { key: "provider", label: "{Provider}", kind: "text" };

interface Target { id: string; name: string; type: string }

export const REPORTS: ReportDef[] = [
  {
    id: "onward", n: 1, title: "{Capture}",
    note: "A tap or order counts for the last {provider} who served that {visit} before it, once per {counter} per {visit}. A {visit} counts once for each {provider} who served it. Taps before any {service} are listed on their own and credited to nobody.",
    columns: [providerCol, { key: "served", label: "{Visit_plural} served", kind: "int" }],
    dynamicColumns: (d) => [
      ...((d.targets as Target[] | undefined) ?? []).map((t): Column => ({ key: `t:${t.id}`, label: t.name, kind: "pct" })),
      { key: "any_pct", label: "Any onward", kind: "pct" },
      { key: "change", label: "Change vs previous period", kind: "pts" },
    ],
    rows: (d) => {
      const out: Row[] = d.rows.map((r) => {
        const row: Row = { ...r, change: r.any_pct != null && r.any_pct_prev != null ? Number(r.any_pct) - Number(r.any_pct_prev) : null };
        for (const [id, v] of Object.entries((r.targets as Record<string, { pct: number }>) ?? {})) row[`t:${id}`] = v.pct;
        for (const t of (d.targets as Target[] | undefined) ?? []) row[`t:${t.id}`] ??= 0;
        return row;
      });
      const before = (d.before_service as Record<string, number> | undefined) ?? {};
      if (Object.keys(before).length) {
        // These have no share: nobody served them before, so there is nothing to take a percentage of.
        const row: Row = { provider: "Before any {service}, number of {visit_plural}", total: true, counts: true };
        for (const [id, n] of Object.entries(before)) row[`t:${id}`] = n;
        out.push(row);
      }
      return out;
    },
    splits: ["none"],
    chart: { kind: "bars", label: "provider", value: "any_pct", unit: "pct", title: "Any onward, by {provider}" },
  },
  {
    id: "discipline", n: 2, title: "Data discipline",
    note: "Each count is an action by a {user} that skips a step or overrides a rule. Figures above the median for their column show in red.",
    columns: [
      { key: "user", label: "{User}", kind: "text" },
      { key: "role", label: "Role", kind: "text" },
      { key: "no_mobile", label: "No-mobile {booking_plural}", kind: "int", flagHigh: true },
      { key: "cap_override", label: "Overrides", kind: "int", flagHigh: true },
      { key: "undo", label: "Undos", kind: "int", flagHigh: true },
      { key: "out_of_order", label: "Out of order", kind: "int", flagHigh: true },
      { key: "guard_override", label: "Guard overrides", kind: "int", flagHigh: true },
      { key: "correction", label: "Corrections", kind: "int", flagHigh: true },
      { key: "buffer_refused", label: "Buffer refusals", kind: "int", flagHigh: true },
      { key: "total", label: "Total", kind: "int" },
    ],
    splits: ["none"],
    without: ["provider"],
    chart: { kind: "bars", label: "user", value: "total", unit: "int", title: "Flags per {user}" },
  },
  {
    id: "mix", n: 3, title: "{Booking} mix",
    note: "How each {visit} began: a {booking} made at a {counter}, a {booking} made on a {booking} link, a walk-in, a direct {token}, or a P-series {token}.",
    columns: [
      providerCol,
      { key: "prebook", label: "Pre-book", kind: "int" },
      { key: "walk_in", label: "{Walk_in}", kind: "int" },
      { key: "direct", label: "{Direct_token}", kind: "int" },
      { key: "link", label: "{Booking} link", kind: "int" },
      { key: "otc", label: "P-series", kind: "int" },
      { key: "total", label: "Total", kind: "int" },
    ],
    splits: ["none", "day"],
    chart: {
      kind: "stacked", label: "provider", title: "Share of each way in",
      parts: [
        { key: "prebook", label: "Pre-book" }, { key: "walk_in", label: "{Walk_in}" }, { key: "direct", label: "{Direct_token}" },
        { key: "link", label: "{Booking} link" }, { key: "otc", label: "P-series" },
      ],
    },
  },
  {
    id: "lead_time", n: 4, title: "{Booking} lead time",
    note: "Time from making a {booking} to the start of its {shift}.",
    columns: [{ key: "bucket_label", label: "Lead time", kind: "text" }, { key: "n", label: "{Booking_plural}", kind: "int" }, { key: "pct", label: "Share", kind: "pct" }],
    rows: (d) => d.rows.map((r) => ({ ...r, bucket_label: LEAD_BUCKETS[Number(r.bucket)] ?? "" })),
    splits: ["none"],
    chart: { kind: "bars", label: "bucket_label", value: "n", unit: "int", title: "{Booking_plural} by lead time" },
  },
  {
    id: "arrival", n: 5, title: "Arrival against the {shift}",
    note: "When {person_plural} with a {booking} checked in: before their {shift} began, during it, or after it ended. The last two columns count from the start of the {shift}; negative is before it.",
    columns: [
      providerCol,
      { key: "arrived", label: "Booked {visit_plural}", kind: "int" },
      { key: "before", label: "Before the {shift}", kind: "int" },
      { key: "during", label: "During it", kind: "int" },
      { key: "after", label: "After it", kind: "int" },
      { key: "during_pct", label: "Share during", kind: "pct" },
      { key: "median_from_start_min", label: "From its start (median)", kind: "drift" },
      { key: "mean_from_start_min", label: "From its start (mean)", kind: "drift" },
    ],
    splits: ["none"],
    chart: {
      kind: "stacked", label: "provider", title: "Before, during and after the {shift}",
      parts: [{ key: "before", label: "Before" }, { key: "during", label: "During" }, { key: "after", label: "After" }],
    },
  },
  {
    id: "service", n: 6, title: "{Service_time}",
    note: "From the last call of a {token} to its end at that {counter}. Each {service} is in one row: counted, or left out because it took under 30 seconds, far longer than usual, or was not ended by anybody. Median first, mean beside it.",
    columns: [
      providerCol,
      { key: "split", label: "", kind: "text" },
      { key: "n", label: "{Service_plural}", kind: "int" },
      { key: "median_min", label: "Median", kind: "min" },
      { key: "mean_min", label: "Mean", kind: "min" },
      { key: "target_min", label: "Target", kind: "min" },
      { key: "vs_target", label: "vs target", kind: "drift" },
      { key: "excluded", label: "Left out", kind: "int" },
    ],
    rows: (d) => d.rows.map((r) => ({ ...r, vs_target: r.median_min != null && r.target_min != null ? Number(r.median_min) - Number(r.target_min) : null })),
    splits: ["none", "day", "weekday", "hour"],
    chart: { kind: "bars", label: "provider", value: "median_min", unit: "min", title: "Median {service_time} by {provider}" },
  },
  {
    id: "wait", n: 7, title: "Wait time",
    note: "From check-in, return or transfer-in to the first call at that {counter}. Direct {token_plural} do not wait and are left out, and so is who was never served: they are in report 10.",
    columns: [
      providerCol,
      { key: "split", label: "", kind: "text" },
      { key: "n", label: "Waits", kind: "int" },
      { key: "median_min", label: "Median", kind: "min" },
      { key: "mean_min", label: "Mean", kind: "min" },
      { key: "p90_min", label: "90th pct", kind: "min" },
    ],
    splits: ["none", "day", "weekday", "hour"],
    chart: { kind: "bars", label: "provider", value: "median_min", unit: "min", title: "Median wait by {provider}" },
  },
  {
    id: "turnaround", n: 8, title: "Turnaround",
    note: "From check-in to {checkout}, for {visit_plural} that were checked out.",
    columns: [
      { key: "split", label: "", kind: "text" },
      { key: "n", label: "{Visit_plural}", kind: "int" },
      { key: "median_min", label: "Median", kind: "min" },
      { key: "mean_min", label: "Mean", kind: "min" },
      { key: "p90_min", label: "90th pct", kind: "min" },
    ],
    splits: ["none", "day", "weekday", "hour"],
    chart: { kind: "bars", label: "split", value: "median_min", unit: "min", title: "Median turnaround" },
  },
  {
    id: "pipeline", n: 9, title: "{Counter_type.pipeline} stages",
    note: "{Order} to start, start to {ready} and the total, per {counter_type.pipeline}. {Ready} to collected counts only {order_plural} whose collection was tapped.",
    columns: [
      { key: "pipeline", label: "{Counter_type.pipeline}", kind: "text" },
      { key: "n", label: "{Order_plural}", kind: "int" },
      { key: "to_start_median_min", label: "{Order} to start", kind: "min" },
      { key: "start_to_ready_median_min", label: "Start to {ready}", kind: "min" },
      { key: "total_median_min", label: "Total (median)", kind: "min" },
      { key: "total_mean_min", label: "Total (mean)", kind: "min" },
      { key: "ready_to_collected_median_min", label: "{Ready} to collected", kind: "min" },
      { key: "busiest_hour", label: "Busiest hour", kind: "hour" },
      { key: "fastest_min", label: "Fastest", kind: "min" },
      { key: "slowest_min", label: "Slowest", kind: "min" },
    ],
    splits: ["none"],
    without: ["provider"],
    chart: { kind: "bars", label: "pipeline", value: "total_median_min", unit: "min", title: "Median total by {counter_type.pipeline}" },
  },
  {
    id: "lost", n: 10, title: "Lost {visit_plural}",
    note: "No-shows are {booking_plural} closed without a check-in. Declined means the {person} would not see another {provider}. {Missed} and walked out come from the queue: each {visit} once, and only when nobody served it that day.",
    columns: [
      providerCol,
      { key: "date", label: "Date", kind: "date" },
      { key: "no_show", label: "No-shows", kind: "int" },
      { key: "declined", label: "Declined another {provider}", kind: "int" },
      { key: "missed", label: "{Missed}", kind: "int" },
      { key: "walked_out", label: "Walked out", kind: "int" },
      { key: "total", label: "Total", kind: "int" },
    ],
    splits: ["none", "day"],
    chart: { kind: "bars", label: "provider", value: "total", unit: "int", title: "Lost {visit_plural} by {provider}" },
  },
  {
    id: "source", n: 11, title: "{Booking_plural} by source",
    note: "Where each {booking} was made: the {counter} and {user}, or the {booking} link's label. Show-ups are {booking_plural} that checked in, as a share of all {booking_plural} of the period. A scan is one opening of a {location}'s printed check-in code.",
    columns: [
      { key: "source", label: "Source", kind: "text" },
      { key: "user", label: "{User}", kind: "text" },
      { key: "bookings", label: "{Booking_plural}", kind: "int" },
      { key: "showed", label: "Show-ups", kind: "int" },
      { key: "show_pct", label: "Show-up rate", kind: "pct" },
    ],
    splits: ["none"],
    chart: { kind: "bars", label: "source", value: "bookings", unit: "int", title: "{Booking_plural} by source" },
  },
  {
    id: "heatmap", n: 12, title: "Peak heat map",
    note: "Check-ins by weekday and hour, in the {location}'s own time. The hours after midnight belong to the weekday the business day began on.",
    columns: [{ key: "weekday", label: "Weekday", kind: "weekday" }, { key: "hour", label: "Hour", kind: "hour" }, { key: "n", label: "Check-ins", kind: "int" }],
    splits: ["none"],
    chart: { kind: "heatmap", title: "Check-ins by weekday and hour" },
  },
  {
    id: "transfers", n: 13, title: "Transfers",
    note: "Transfers out and in per {provider}, how often the guard warning was overridden, and how often a suggestion on screen was followed. A suggestion counts once, however often it was shown.",
    columns: [
      providerCol,
      { key: "out", label: "Transfers out", kind: "int" },
      { key: "in", label: "Transfers in", kind: "int" },
      { key: "guard_overridden", label: "Guard warnings overridden", kind: "int" },
    ],
    splits: ["none"],
    chart: { kind: "bars", label: "provider", value: "out", unit: "int", title: "Transfers out by {provider}" },
  },
  {
    id: "uptime", n: 14, title: "{Counter_type.display} uptime",
    note: "A screen counts as offline after 90 seconds without a sign of life, from the first time it was paired until it is removed.",
    columns: [
      { key: "display", label: "{Counter_type.display}", kind: "text" },
      { key: "date", label: "Date", kind: "date" },
      { key: "offline_min", label: "Offline minutes", kind: "int" },
    ],
    splits: ["none"],
    without: ["provider", "hours"],
    chart: { kind: "bars", label: "display", value: "offline_min", unit: "int", title: "Offline minutes" },
  },
  {
    id: "forecast", n: 15, title: "Expected against actual arrivals",
    note: "Before each {shift} begins, QuDesk writes down how many check-ins it expects in every hour: the {booking_plural} that usually turn up, and the usual number of {walk_in_plural}. Here that stands beside the check-ins that came. Off per hour is the average difference, up or down.",
    columns: [
      providerCol,
      { key: "split", label: "", kind: "text" },
      { key: "hours", label: "Hours", kind: "int" },
      { key: "expected", label: "Expected", kind: "num" },
      { key: "actual", label: "Came", kind: "int" },
      { key: "error_per_hour", label: "Off per hour", kind: "num" },
    ],
    splits: ["none", "day", "hour"],
    chart: { kind: "bars", label: "provider", value: "error_per_hour", unit: "num", title: "Off per hour, by {provider}" },
  },
  {
    id: "walked_out", n: 16, title: "Walked out",
    note: "{Visit_plural} that ended without anybody serving them. How long they waited is known when the desk checked them out. Who left without a word is found when the day is closed, so their time stays out of the median and mean.",
    columns: [
      providerCol,
      { key: "hour", label: "Hour", kind: "hour" },
      { key: "n", label: "Walked out", kind: "int" },
      { key: "timed", label: "Wait known", kind: "int" },
      { key: "median_wait_min", label: "Median wait before leaving", kind: "min" },
      { key: "mean_wait_min", label: "Mean wait", kind: "min" },
    ],
    splits: ["none"],
    chart: { kind: "bars", label: "hour", value: "n", unit: "int", title: "Walked out by hour" },
  },
];

export function reportById(id: string): ReportDef | undefined {
  return REPORTS.find((r) => r.id === id);
}

const SPLIT_LABEL: Record<Split, string> = { none: "", day: "Date", weekday: "Weekday", hour: "Hour" };
const WEEKDAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** The columns for one response: location first when grouped, the split column named or dropped. */
export function columnsFor(def: ReportDef, data: ReportData, opts: { grouped: boolean; split: Split }): Column[] {
  let cols = [...def.columns, ...(def.dynamicColumns?.(data) ?? [])];
  cols = cols.flatMap((c): Column[] => {
    if (c.key !== "split") return [c];
    if (opts.split === "none") return [];
    return [{ key: "split", label: SPLIT_LABEL[opts.split], kind: opts.split === "day" ? "date" : opts.split === "weekday" ? "weekday" : "hour" }];
  });
  if (def.id === "mix" && opts.split === "day") cols = cols.map((c) => (c.key === "provider" ? { key: "date", label: "Date", kind: "date" } : c));
  if (def.id === "lost" && opts.split !== "day") cols = cols.filter((c) => c.key !== "date");
  if (opts.grouped) cols = [{ key: "location", label: "{Location}", kind: "text" }, ...cols];
  return cols;
}

/** The columns that name a bar: everything that makes its row, so that no two bars have one name. */
export function rowNameKeys(cols: Column[], label: string, grouped: boolean): string[] {
  const has = (k: string) => cols.some((c) => c.key === k);
  // An hour or a source is read after whose it is, or before who made it.
  const before = [grouped ? "location" : "", label === "hour" ? "provider" : ""];
  const after = ["user", "split", "date"].filter((k) => k !== label);
  return [...before, label, ...after].filter((k) => k && has(k));
}

export function rowsFor(def: ReportDef, data: ReportData): Row[] {
  return def.rows ? def.rows(data) : data.rows;
}

/** Formats one cell for the table and the CSV. Times are minutes with one decimal. Dates take the {location}'s style when it is given; a file keeps YYYY-MM-DD. */
export function formatCell(kind: ColumnKind, v: unknown, locale = "en-IN", dateFormat?: DateFormat): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "string" && kind !== "text" && kind !== "date" && kind !== "weekday" && kind !== "hour" && Number.isNaN(Number(v))) return v;
  const n = Number(v);
  switch (kind) {
    case "text": return String(v);
    case "int": return Number.isFinite(n) ? formatCount(n, locale) : String(v);
    case "num": return n.toFixed(1);
    case "min": return `${n.toFixed(1)} min`;
    case "pct": return `${n.toFixed(n % 1 === 0 ? 0 : 1)}%`;
    case "pts": return `${n > 0 ? "+" : ""}${n.toFixed(1)} pts`;
    case "drift": return n === 0 ? "0 min" : `${n > 0 ? "+" : "−"}${Math.abs(n).toFixed(1)} min`;
    case "hours": return `${n.toFixed(1)} h`;
    case "hour": return `${String(n).padStart(2, "0")}:00`;
    case "weekday": return WEEKDAYS[n] ?? String(v);
    case "date": return dateFormat ? formatPlainDate(String(v), dateFormat) : String(v).slice(0, 10);
  }
}

/** One cell of a row. A row of counts holds plain numbers where the column has shares. */
export function cellText(c: Column, r: Row, locale?: string, dateFormat?: DateFormat): string {
  return formatCell(r.counts && c.kind === "pct" ? "int" : c.kind, r[c.key], locale, dateFormat);
}

/** Per column with `flagHigh`, the median of its values: cells above it are flagged. */
export function columnMedians(cols: Column[], rows: Row[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of cols.filter((x) => x.flagHigh)) {
    const xs = rows.map((r) => Number(r[c.key])).filter(Number.isFinite).sort((a, b) => a - b);
    if (!xs.length) continue;
    const m = xs.length % 2 ? xs[(xs.length - 1) / 2]! : (xs[xs.length / 2 - 1]! + xs[xs.length / 2]!) / 2;
    out.set(c.key, m);
  }
  return out;
}

/**
 * CSV of a report table. Cells that a spreadsheet would read as a formula are prefixed
 * with an apostrophe. Reports carry no mobile numbers (the facts hold none).
 */
export function toCsv(headers: string[], cols: Column[], rows: Row[]): string {
  const lines = [headers.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(cols.map((c) => {
      const v = r[c.key];
      if (v === null || v === undefined) return "";
      return csvCell(c.kind === "text" || c.kind === "date" || c.kind === "weekday" || c.kind === "hour" ? formatCell(c.kind, v) : String(v));
    }).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
