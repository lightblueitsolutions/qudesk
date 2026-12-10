/**
 * Report permissions (LBIT v4.1 §6.1, §6.3; decision-log D-0151). Every report has its own
 * `reports.<id>.view` and `reports.<id>.export` keys, and `reports.all` gives every report,
 * including reports added to the product later. Reports are grouped for the role editor.
 *
 * Schedule and share are report verbs in the standard; QuDesk has neither, so the editor
 * shows those columns disabled.
 */
import { REPORTS } from "../reports/catalogue";

export const ALL_REPORTS_KEY = "reports.all";
export type ReportVerb = "view" | "export";
export const REPORT_VERBS: readonly ReportVerb[] = ["view", "export"];
/** Columns in the editor's Reports section; the last two never apply in QuDesk. */
export const REPORT_COLUMNS = ["view", "export", "schedule", "share"] as const;
export const REPORT_COLUMN_LABEL: Record<(typeof REPORT_COLUMNS)[number], string> = { view: "View", export: "Export", schedule: "Schedule", share: "Share" };

export const reportKey = (id: string, verb: ReportVerb) => `reports.${id}.${verb}`;

export interface ReportGroupDef { id: string; title: string; reports: readonly string[] }

/** Report groups in the editor. Every report id appears in exactly one group (unit-tested). */
export const REPORT_GROUPS: readonly ReportGroupDef[] = [
  { id: "flow", title: "Flow and onward {visit_plural}", reports: ["onward", "transfers", "pipeline", "lost", "walked_out"] },
  { id: "bookings", title: "{Booking_plural} and arrivals", reports: ["mix", "lead_time", "arrival", "source"] },
  { id: "time", title: "Waiting and {service_time}", reports: ["wait", "service", "turnaround", "heatmap", "forecast"] },
  { id: "control", title: "Discipline and devices", reports: ["discipline", "uptime"] },
];

const TITLE = new Map(REPORTS.map((r) => [r.id, r.title]));
/** Report ids in report order. */
export const REPORT_ORDER: readonly string[] = REPORTS.map((r) => r.id);

export const reportTitle = (id: string) => TITLE.get(id) ?? id;

/** The catalogue entries for reports, in report order. */
export const REPORT_PERMISSION_DEFS: readonly { key: string; description: string }[] = [
  { key: ALL_REPORTS_KEY, description: "Full access to all reports, including new ones" },
  ...REPORTS.flatMap((r) => [
    { key: reportKey(r.id, "view"), description: `See the report: ${r.title}` },
    { key: reportKey(r.id, "export"), description: `Export the report: ${r.title}` },
  ]),
];

export const REPORT_PERMISSION_KEYS: readonly string[] = REPORT_PERMISSION_DEFS.map((d) => d.key);
const PER_REPORT = REPORT_PERMISSION_KEYS.filter((k) => k !== ALL_REPORTS_KEY);

/** Keys with `reports.all` expanded into every report key, as the database does. */
export function expandReports(keys: Iterable<string>): Set<string> {
  const s = new Set(keys);
  if (s.has(ALL_REPORTS_KEY)) for (const k of PER_REPORT) s.add(k);
  return s;
}

/** Can the holder of these permissions open this report? */
export const canSeeReport = (can: (k: string) => boolean, id: string) => can(ALL_REPORTS_KEY) || can(reportKey(id, "view"));
export const canExportReport = (can: (k: string) => boolean, id: string) => can(ALL_REPORTS_KEY) || can(reportKey(id, "export"));

/** The first report this person can open, for the menu link; null when none. */
export function firstReport(can: (k: string) => boolean): string | null {
  return REPORTS.find((r) => canSeeReport(can, r.id))?.id ?? null;
}
