/**
 * The role editor's grid (D-0140, v4.1 §6.3 in D-0151): each permission area (module) split
 * into the things a manager recognises, with Full access / View / Create / Edit / Delete /
 * Approve / Export columns and any further permissions under "More permissions". Reports
 * have their own section (lib/permissions/reports.ts). Every catalogue key appears exactly once (unit-tested), so
 * the grid is the whole catalogue in a shape that reads like a module × action table.
 *
 * Labels carry label placeholders and are resolved with the tenant's words at render time.
 */
export type MatrixAction = "view" | "create" | "edit" | "delete" | "approve" | "export";
export const MATRIX_ACTIONS: readonly MatrixAction[] = ["view", "create", "edit", "delete", "approve", "export"];
export const MATRIX_ACTION_LABEL: Record<MatrixAction, string> = { view: "View", create: "Create", edit: "Edit", delete: "Delete", approve: "Approve", export: "Export" };

export interface MatrixRow {
  label: string;
  view?: string;
  create?: string;
  edit?: string;
  delete?: string;
  approve?: string;
  export?: string;
  /** Access sub-permissions: grant something extra. Shown under "More permissions". */
  subs?: readonly string[];
  /** Behaviour limits: ticking one removes ability. Full access never ticks these. */
  limits?: readonly string[];
}

/** Rows per permission group id (lib/permissions/groups.ts). */
export const PERMISSION_MATRIX: Readonly<Record<string, readonly MatrixRow[]>> = {
  bookings: [
    { label: "{Booking_plural}", view: "bookings.view", create: "bookings.create", edit: "bookings.edit", delete: "bookings.cancel", subs: ["bookings.no_mobile"] },
  ],
  arrival: [
    { label: "{Visit_plural}", view: "visits.view", create: "visits.create", subs: ["visits.walk_in", "visits.checkout", "visits.reprint"] },
  ],
  calling: [
    { label: "Own {counter}", create: "calls.create", subs: ["direct_tokens.create"] },
    { label: "{Queue_plural}", edit: "calls.manage", subs: ["calls.out_of_order", "transfers.create", "returning.create"] },
  ],
  stops: [
    { label: "{Counter_type.touchpoint_plural}", create: "touches.create" },
    { label: "{Counter_type.pipeline} jobs", create: "orders.create", edit: "orders.advance", subs: ["orders.otc_token"] },
  ],
  control: [
    { label: "{Tag_plural}, limits and corrections", subs: ["tags.assign", "tags.manage", "caps.override", "events.correct"] },
  ],
  register: [
    { label: "{Person} details", view: "contacts.view", edit: "contacts.manage", subs: ["contacts.phone_full"] },
  ],
  setup: [
    { label: "{Location_plural}", view: "locations.view", edit: "locations.manage", subs: ["settings.location_regional.manage"] },
    { label: "{Hall_plural}", edit: "halls.manage" },
    { label: "{Counter_plural}", edit: "counters.manage" },
    { label: "{Queue_plural}", edit: "queues.manage" },
    { label: "{Provider_plural}", edit: "providers.manage" },
    { label: "{Shift_plural}", view: "shifts.view", edit: "shifts.manage" },
    { label: "{Counter_type.pipeline_plural}", edit: "pipelines.manage" },
    { label: "{Counter_type.display_plural}", edit: "displays.manage" },
    { label: "{Booking} links", edit: "booking_links.manage" },
    { label: "SMS and WhatsApp", edit: "messaging.manage" },
    { label: "Message and print templates", edit: "templates.manage" },
  ],
  access: [
    { label: "{User_plural}", view: "users.view", create: "users.create", edit: "users.edit", delete: "users.deactivate", subs: ["users.landing_page"] },
    { label: "Roles", view: "roles.view", edit: "roles.manage" },
  ],
  settings: [
    { label: "Settings", view: "settings.view", edit: "settings.manage" },
    { label: "Words", edit: "labels.manage" },
  ],
  monitoring: [
    { label: "Live view", view: "live.view" },
    { label: "Today", view: "reports.view", subs: ["reports.compare_locations"] },
    { label: "Own statistics", view: "reports.own_stats" },
  ],
  oversight: [
    { label: "Audit log", view: "audit.view", export: "audit.export" },
    { label: "Data requests", edit: "privacy.manage" },
  ],
};

/**
 * Groups shown as "Other switches" cards after the module grid (v4.1 §6.3): permissions that
 * are not a module and follow the role alone (D-0138).
 */
export const SWITCH_GROUPS: ReadonlySet<string> = new Set(["control"]);

/** The group whose report keys are shown in the separate Reports section. */
export const REPORTS_GROUP = "monitoring";

/** Every key a row holds, in column order then extras. */
export const rowKeys = (r: MatrixRow): string[] =>
  [...MATRIX_ACTIONS.map((a) => r[a]), ...(r.subs ?? []), ...(r.limits ?? [])].filter((k): k is string => !!k);

/** What Full access ticks: every column and every access sub-permission, never a limit. */
export const fullKeys = (r: MatrixRow): string[] =>
  [...MATRIX_ACTIONS.map((a) => r[a]), ...(r.subs ?? [])].filter((k): k is string => !!k);

/** Keys in a View column: what "View only" turns on for a module. */
export const VIEW_KEYS: ReadonlySet<string> = new Set(
  Object.values(PERMISSION_MATRIX).flatMap((rows) => rows.map((r) => r.view).filter((k): k is string => !!k)),
);
