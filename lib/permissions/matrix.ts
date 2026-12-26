/**
 * The Role Master grid (v6 §8.6, D-0161; earlier D-0140, D-0151). Cards of rows a manager
 * recognises, each with the columns Full | View | Create & edit | Delete | Export | Other (D-0181). Any further
 * key of a row is a tick listed in its Other column. Day-to-day work comes first, then one
 * card per Settings group in the menu's order (built from lib/settings/screens.ts), then the
 * switches that follow the role alone, then Reports (lib/permissions/reports.ts). Every
 * catalogue key appears exactly once (unit-tested), so the grid is the whole catalogue.
 *
 * Labels of day-to-day rows carry label placeholders, resolved with the tenant's words at
 * render time; Settings rows use the fixed English screen names (v6 §8.2).
 */
import { SCREEN_GROUPS, SETTINGS_SCREENS, screenKey, type ScreenIcon } from "../settings/screens";
import type { GroupIcon } from "./groups";

export type MatrixColumn = "view" | "manage" | "delete" | "export";
export const MATRIX_COLUMNS: readonly { id: MatrixColumn; label: string }[] = [
  { id: "view", label: "View" }, { id: "manage", label: "Create & edit" }, { id: "delete", label: "Delete" },
  // Owner decision D-0181 (v6.1 §6.3): the D-0161 layout plus its own Export column.
  { id: "export", label: "Export" },
];

export interface MatrixRow {
  label: string;
  view?: string;
  manage?: string;
  delete?: string;
  export?: string;
  /** Further permissions of this row, ticked in the Other column. */
  other?: readonly string[];
}

export interface MatrixCard {
  id: string;
  /** Day-to-day cards take title, summary and icon from this permission group. */
  groupId?: string;
  title?: string;
  icon?: GroupIcon | ScreenIcon;
  rows: readonly MatrixRow[];
}

/** Daily work, in the order a visit runs. */
export const DAY_CARDS: readonly MatrixCard[] = [
  { id: "bookings", groupId: "bookings", rows: [
    { label: "{Booking_plural}", view: "bookings.view", manage: "bookings.create", delete: "bookings.cancel", other: ["bookings.edit", "bookings.no_mobile"] },
  ] },
  { id: "arrival", groupId: "arrival", rows: [
    { label: "{Visit_plural}", view: "visits.view", manage: "visits.create", other: ["visits.walk_in", "visits.checkout", "visits.reprint"] },
  ] },
  { id: "calling", groupId: "calling", rows: [
    { label: "Own {counter}", manage: "calls.create", other: ["direct_tokens.create"] },
    { label: "{Queue_plural}", manage: "calls.manage", other: ["calls.out_of_order", "transfers.create", "returning.create"] },
  ] },
  { id: "stops", groupId: "stops", rows: [
    { label: "{Counter_type.touchpoint_plural}", manage: "touches.create" },
    { label: "{Counter_type.pipeline} jobs", manage: "orders.create", other: ["orders.advance", "orders.otc_token"] },
  ] },
  { id: "register", groupId: "register", rows: [
    { label: "{Person} details", view: "contacts.view", manage: "contacts.manage", other: ["contacts.phone_full"] },
  ] },
  { id: "shifts", title: "{Shift_plural}", icon: "calendar-clock", rows: [
    { label: "{Shift_plural} board", view: "shifts.view", manage: "shifts.manage" },
  ] },
  { id: "monitoring", groupId: "monitoring", rows: [
    { label: "Live view", view: "live.view" },
    { label: "Today", view: "reports.view", other: ["reports.compare_locations"] },
    { label: "Own statistics", view: "reports.own_stats" },
  ] },
];

/** One card per Settings menu group, rows = its screens (v6 §8.6). */
export const SETTINGS_CARDS: readonly MatrixCard[] = SCREEN_GROUPS.map((g) => ({
  id: `settings-${g.id}`,
  title: g.name,
  icon: g.icon,
  rows: SETTINGS_SCREENS.filter((s) => s.group === g.id && !s.superAdminOnly).map((s) => ({
    label: s.name,
    view: screenKey(s, "view"),
    manage: s.actions.includes("manage") ? screenKey(s, "manage") : undefined,
    delete: s.actions.includes("delete") ? screenKey(s, "delete") : undefined,
    export: s.extras.find((k) => k.endsWith(".export")),
    other: s.extras.filter((k) => !k.endsWith(".export")),
  })),
})).filter((c) => c.rows.length);

/** The same Settings groups under their menu heading, for the editor's sub-headings. */
export const SETTINGS_CARD_HEAD: Readonly<Record<string, string>> = Object.fromEntries(SCREEN_GROUPS.map((g) => [`settings-${g.id}`, g.head]));

/** Switches that are not a module and follow the role alone (D-0138). */
export const SWITCH_GROUP = "control";
export const SWITCH_KEYS: readonly string[] = ["tags.assign", "caps.override", "events.correct"];

/** Every key a row holds, in column order then Other. */
export const rowKeys = (r: MatrixRow): string[] =>
  [r.view, r.manage, r.delete, r.export, ...(r.other ?? [])].filter((k): k is string => !!k);
