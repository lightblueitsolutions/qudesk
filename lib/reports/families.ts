/**
 * The 16 reports in four families: one menu link each, and the reports of a family as tabs on its pages (D-0490).
 * Every report of the catalogue is in exactly one family (families.test.ts).
 */
import type { NavIcon } from "@/lib/nav/menu";

export interface ReportFamily { id: string; title: string; icon: NavIcon; reports: string[] }

export const REPORT_FAMILIES: ReportFamily[] = [
  { id: "waiting", title: "Waiting and {service}", icon: "clock", reports: ["wait", "service", "turnaround", "pipeline"] },
  { id: "flow", title: "{Person} flow", icon: "footprints", reports: ["onward", "heatmap", "lost", "walked_out"] },
  { id: "bookings", title: "{Booking_plural}", icon: "calendar-check", reports: ["mix", "lead_time", "source", "arrival", "forecast"] },
  { id: "staff", title: "Staff and screens", icon: "shield-check", reports: ["discipline", "transfers", "uptime"] },
];

export const familyOf = (report: string): ReportFamily => REPORT_FAMILIES.find((f) => f.reports.includes(report)) ?? REPORT_FAMILIES[0]!;
