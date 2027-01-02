/**
 * Central dashboard derivations (D-0230): organisation benchmarks across locations, the
 * colour of each comparison cell, and the plain-words insights a central team reads first.
 *
 * Pure and unit-tested. Figures come from `public.central_dashboard`, which reads the same
 * derived facts as Today and the reports. Strings carry label placeholders; the page
 * resolves them with the tenant's words and passes location names as values.
 */

export type CentralPeriod = "today" | "7d" | "4w";
export const CENTRAL_PERIODS: { id: CentralPeriod; label: string; prev: string }[] = [
  { id: "today", label: "Today", prev: "same day last week" },
  { id: "7d", label: "7 days", prev: "previous 7 days" },
  { id: "4w", label: "4 weeks", prev: "previous 4 weeks" },
];
export function parseCentralPeriod(v: string | string[] | undefined): CentralPeriod {
  const s = Array.isArray(v) ? v[0] : v;
  return s === "7d" || s === "4w" ? s : "today";
}

export interface CentralWorkspace { counter_id: string; name: string; type: string; n: number; median_min: number | null; mean_min: number | null }
export interface CentralLocation {
  location_id: string; from: string; to: string;
  visits: number; visits_prev: number; served: number; served_prev: number; waits: number;
  wait_median_min: number | null; wait_mean_min: number | null; wait_p90_min: number | null; wait_median_prev_min: number | null;
  service_median_min: number | null; service_mean_min: number | null;
  capture_pct: number | null; capture_pct_prev: number | null;
  /** Served {visit_plural} that went on to another stop: the exact counts behind the percentages. */
  onward: number; onward_prev: number;
  walked_out: number; walked_out_prev: number;
  flags: number; flags_prev: number; flag_kinds: Record<string, number>;
  top_flag: { user: string; n: number; kind: string } | null;
  prompts: number; overrun_prompts: number;
  /** Clock hours with a forecast, how far off it was per hour, and how many came per hour. */
  forecast_hours: number; forecast_error: number | null; forecast_actual: number | null;
  waiting_now: number; tvs: number; tvs_online: number;
  daily: { date: string; visits: number; wait_median_min: number | null }[];
  workspaces: CentralWorkspace[];
}
export interface CentralData { period: CentralPeriod; days: number; now: string; locations: CentralLocation[] }

/** Smallest samples before a figure is compared at all, so one slow visit is not an "outlier". */
export const MIN_WAITS = 10;
export const MIN_VISITS = 20;
export const MIN_SERVED = 10;
export const MIN_HOURS = 8;

export function median(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m]! : Math.round(((v[m - 1]! + v[m]!) / 2) * 10) / 10;
}

const pct = (n: number, d: number) => (d > 0 ? Math.round((1000 * n) / d) / 10 : null);
export const walkedOutPct = (l: CentralLocation) => (l.visits >= MIN_VISITS ? pct(l.walked_out, l.visits) : null);
export const flagsPer100 = (l: CentralLocation) => (l.visits >= MIN_VISITS ? pct(l.flags, l.visits) : null);
const waitOf = (l: CentralLocation) => (l.waits >= MIN_WAITS ? l.wait_median_min : null);
const captureOf = (l: CentralLocation) => (l.served >= MIN_SERVED ? l.capture_pct : null);

export interface Benchmarks {
  wait: number | null; service: number | null; walkedOutPct: number | null; capture: number | null; flagsPer100: number | null;
}

/** The organisation benchmark for each metric: the median across locations with enough data. */
export function benchmarks(locs: CentralLocation[]): Benchmarks {
  const nn = (xs: (number | null)[]) => median(xs.filter((x): x is number => x !== null));
  return {
    wait: nn(locs.map(waitOf)),
    service: nn(locs.map((l) => (l.waits >= MIN_WAITS ? l.service_median_min : null))),
    walkedOutPct: nn(locs.map(walkedOutPct)),
    capture: nn(locs.map(captureOf)),
    flagsPer100: nn(locs.map(flagsPer100)),
  };
}

export type Tone = "ok" | "warn" | "bad";

/**
 * Colour against the organisation benchmark (ux-spec 10.0): at or under it is ok, up to 25%
 * over is warn, beyond is bad. `higherIsBetter` flips it for {capture}.
 */
export function toneVs(value: number | null, org: number | null, higherIsBetter = false): Tone | null {
  if (value === null || org === null) return null;
  if (higherIsBetter) {
    if (value >= org) return "ok";
    return value >= org - 5 ? "warn" : "bad";
  }
  if (value <= org) return "ok";
  if (org === 0) return value > 0 ? "bad" : "ok";
  return value <= org * 1.25 ? "warn" : "bad";
}

export interface Insight {
  id: string;
  tone: Tone | "info";
  locationId: string | null;
  /** Interface string with label placeholders and `{name}` for the location's name. */
  text: string;
  values: Record<string, string | number>;
  /** Where "Open" goes after choosing the location. */
  href: string;
}

const FLAG_WORDS: Record<string, string> = {
  no_mobile: "no-mobile {booking_plural}", cap_override: "cap overrides", undo: "undos", out_of_order: "calls out of turn",
  guard_override: "guard overrides", correction: "corrections", buffer_refused: "buffer refusals",
};
const RANK: Record<Insight["tone"], number> = { bad: 0, warn: 1, info: 2, ok: 3 };

/**
 * What the central team should look at first, worst first. Each rule compares a location
 * with the organisation benchmark or with its own previous period, and only fires on a
 * sample large enough to mean something. Advice only: nothing here blocks anyone.
 */
export function centralInsights(data: CentralData, names: Record<string, string>): Insight[] {
  const locs = data.locations;
  const b = benchmarks(locs);
  const out: Insight[] = [];
  const name = (l: CentralLocation) => names[l.location_id] ?? "";
  const multi = locs.length > 1;

  for (const l of locs) {
    const id = l.location_id;
    const w = waitOf(l);
    if (multi && w !== null && b.wait !== null && b.wait > 0 && w > b.wait * 1.25) {
      out.push({ id: `wait:${id}`, tone: "bad", locationId: id, href: "/reports/wait",
        text: "Median wait {wait} min (mean {mean}), {over}% over the {organisation} median of {org} min.",
        values: { name: name(l), wait: w, mean: l.wait_mean_min ?? "—", over: Math.round((100 * (w - b.wait)) / b.wait), org: b.wait } });
    }
    if (l.waits >= MIN_WAITS && l.wait_median_prev_min !== null && w !== null && l.wait_median_prev_min > 0
        && w - l.wait_median_prev_min >= 3 && w >= l.wait_median_prev_min * 1.25) {
      out.push({ id: `wait-trend:${id}`, tone: "warn", locationId: id, href: "/reports/wait",
        text: "Median wait rose from {prev} to {wait} min against the {period}.",
        values: { name: name(l), prev: l.wait_median_prev_min, wait: w, period: CENTRAL_PERIODS.find((p) => p.id === data.period)!.prev } });
    }
    const wo = walkedOutPct(l);
    if (multi && wo !== null && l.walked_out >= 3 && b.walkedOutPct !== null && wo >= Math.max(b.walkedOutPct * 1.5, b.walkedOutPct + 2)) {
      out.push({ id: `walked:${id}`, tone: "bad", locationId: id, href: "/reports/walked_out",
        text: "{n} walked out without being served ({pct}% of {visit_plural}; {organisation} median {org}%).",
        values: { name: name(l), n: l.walked_out, pct: wo, org: b.walkedOutPct } });
    }
    const cap = captureOf(l);
    if (multi && cap !== null && b.capture !== null && cap <= b.capture - 5) {
      out.push({ id: `capture:${id}`, tone: "warn", locationId: id, href: "/reports/onward",
        text: "{Capture} {cap}%, {gap} pts under the {organisation} median of {org}%.",
        values: { name: name(l), cap, gap: Math.round((b.capture - cap) * 10) / 10, org: b.capture } });
    }
    const f100 = flagsPer100(l);
    if (multi && f100 !== null && l.flags >= 3 && b.flagsPer100 !== null && f100 >= Math.max(b.flagsPer100 * 1.5, b.flagsPer100 + 2)) {
      const top = l.top_flag;
      out.push({ id: `flags:${id}`, tone: "warn", locationId: id, href: "/reports/discipline",
        text: top ? "{n} discipline flags ({per} per 100 {visit_plural}); most from {user}: {top_n} {kind}." : "{n} discipline flags ({per} per 100 {visit_plural}).",
        values: { name: name(l), n: l.flags, per: f100, user: top?.user ?? "", top_n: top?.n ?? 0, kind: top ? FLAG_WORDS[top.kind] ?? top.kind : "" } });
    }
    if (l.visits_prev >= MIN_VISITS) {
      const change = Math.round((100 * (l.visits - l.visits_prev)) / l.visits_prev);
      if (data.period !== "today" && change <= -20) {
        out.push({ id: `visits:${id}`, tone: "warn", locationId: id, href: "/reports/mix",
          text: "{Visit_plural} down {pct}% ({n} against {prev}, {period}).",
          values: { name: name(l), pct: -change, n: l.visits, prev: l.visits_prev, period: CENTRAL_PERIODS.find((p) => p.id === data.period)!.prev } });
      }
    }
    if (l.overrun_prompts >= Math.max(3, data.days)) {
      out.push({ id: `overrun:${id}`, tone: "warn", locationId: id, href: "/reports/transfers",
        text: "{Provider_plural} were warned {n} times about running past the end of their {shift}.",
        values: { name: name(l), n: l.overrun_prompts } });
    }
    if (data.period === "today" && l.tvs > l.tvs_online) {
      out.push({ id: `tv:${id}`, tone: "bad", locationId: id, href: "/displays/preview",
        text: "{off} of {all} {counter_type.display_plural} offline now.",
        values: { name: name(l), off: l.tvs - l.tvs_online, all: l.tvs } });
    }
    if (l.forecast_error !== null && l.forecast_hours >= MIN_HOURS && l.forecast_error >= 2 && l.forecast_error > (l.forecast_actual ?? 0) / 2) {
      out.push({ id: `forecast:${id}`, tone: "info", locationId: id, href: "/reports/forecast",
        text: "Arrivals were {off} an hour more or fewer than expected, where {came} an hour came; advice there is less reliable.",
        values: { name: name(l), off: l.forecast_error, came: l.forecast_actual ?? 0 } });
    }
  }

  // The best location on wait, as a reference others can learn from.
  if (multi && b.wait !== null) {
    const best = locs.filter((l) => waitOf(l) !== null).sort((x, y) => waitOf(x)! - waitOf(y)! || name(x).localeCompare(name(y)))[0];
    if (best && waitOf(best)! < b.wait) {
      out.push({ id: `best:${best.location_id}`, tone: "ok", locationId: best.location_id, href: "/reports/wait",
        text: "Shortest median wait: {wait} min against the {organisation} median of {org} min.",
        values: { name: name(best), wait: waitOf(best)!, org: b.wait } });
    }
  }
  return out.sort((x, y) => RANK[x.tone] - RANK[y.tone] || x.id.localeCompare(y.id));
}

export interface WorkspaceRow {
  key: string; name: string; type: string;
  cells: Record<string, { median_min: number | null; mean_min: number | null; n: number; counter_id: string }>;
  org: number | null; gap: number | null;
}
const TYPE_ORDER: Record<string, number> = { front_desk: 0, service: 1, touchpoint: 2, pipeline: 3 };

/**
 * Median wait by workspace (ux-spec 10.0 item 3): counters matched across locations by name,
 * case and spacing ignored. Gap is the largest minus the smallest value in the row.
 */
export function workspaceMatrix(locs: CentralLocation[]): WorkspaceRow[] {
  const rows = new Map<string, WorkspaceRow>();
  for (const l of locs) {
    for (const w of l.workspaces) {
      const key = `${w.type}:${w.name.trim().replace(/\s+/g, " ").toLowerCase()}`;
      const row = rows.get(key) ?? { key, name: w.name.trim(), type: w.type, cells: {}, org: null, gap: null };
      row.cells[l.location_id] = { median_min: w.median_min, mean_min: w.mean_min, n: w.n, counter_id: w.counter_id };
      rows.set(key, row);
    }
  }
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  return [...rows.values()].map((r) => {
    const vals = Object.values(r.cells).map((c) => c.median_min).filter((x): x is number => x !== null);
    return { ...r, org: median(vals), gap: vals.length > 1 ? Math.round((Math.max(...vals) - Math.min(...vals)) * 10) / 10 : null };
  }).sort((a, b) => (TYPE_ORDER[a.type] ?? 9) - (TYPE_ORDER[b.type] ?? 9) || collator.compare(a.name, b.name));
}

/** Organisation totals for the KPI strip. {Capture} is pooled exactly from each location's served count. */
export function centralTotals(locs: CentralLocation[]) {
  const sum = (f: (l: CentralLocation) => number) => locs.reduce((a, l) => a + f(l), 0);
  const served = sum((l) => l.served);
  const onward = sum((l) => l.onward);
  const servedPrev = sum((l) => l.served_prev);
  const onwardPrev = sum((l) => l.onward_prev);
  return {
    visits: sum((l) => l.visits), visitsPrev: sum((l) => l.visits_prev), waitingNow: sum((l) => l.waiting_now),
    walkedOut: sum((l) => l.walked_out), flags: sum((l) => l.flags), tvs: sum((l) => l.tvs), tvsOnline: sum((l) => l.tvs_online),
    capture: served > 0 ? Math.round((1000 * onward) / served) / 10 : null,
    capturePrev: servedPrev > 0 ? Math.round((1000 * onwardPrev) / servedPrev) / 10 : null,
  };
}
