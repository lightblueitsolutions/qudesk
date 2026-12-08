/**
 * The role editor's grid (D-0140): each permission area (module) split into the things a
 * manager recognises, each with View / Create / Edit / Remove switches and any further
 * permissions as extra switches. Every catalogue key appears exactly once (unit-tested), so
 * the grid is the whole catalogue in a shape that reads like a module × action table.
 *
 * Labels carry label placeholders and are resolved with the tenant's words at render time.
 */
export type MatrixAction = "view" | "create" | "edit" | "remove";
export const MATRIX_ACTIONS: readonly MatrixAction[] = ["view", "create", "edit", "remove"];
export const MATRIX_ACTION_LABEL: Record<MatrixAction, string> = { view: "View", create: "Create", edit: "Edit", remove: "Remove" };

export interface MatrixRow {
  label: string;
  view?: string;
  create?: string;
  edit?: string;
  remove?: string;
  extras?: readonly string[];
}

/** Rows per permission group id (lib/permissions/groups.ts). */
export const PERMISSION_MATRIX: Readonly<Record<string, readonly MatrixRow[]>> = {
  bookings: [
    { label: "{Booking_plural}", view: "bookings.view", create: "bookings.create", edit: "bookings.edit", remove: "bookings.cancel", extras: ["bookings.no_mobile"] },
  ],
  arrival: [
    { label: "{Visit_plural}", view: "visits.view", create: "visits.create", extras: ["visits.walk_in", "visits.checkout", "visits.reprint"] },
  ],
  calling: [
    { label: "Own {counter}", extras: ["calls.create", "direct_tokens.create"] },
    { label: "{Queue_plural}", extras: ["calls.manage", "calls.out_of_order", "transfers.create", "returning.create"] },
  ],
  stops: [
    { label: "{Counter_type.touchpoint_plural}", create: "touches.create" },
    { label: "{Counter_type.pipeline} jobs", create: "orders.create", edit: "orders.advance", extras: ["orders.otc_token"] },
  ],
  control: [
    { label: "{Tag_plural}", edit: "tags.manage", extras: ["tags.assign"] },
    { label: "Limits and corrections", extras: ["caps.override", "events.correct"] },
  ],
  register: [
    { label: "{Person} details", view: "contacts.view", edit: "contacts.manage", extras: ["contacts.phone_full"] },
  ],
  setup: [
    { label: "{Location_plural}", view: "locations.view", edit: "locations.manage", extras: ["settings.location_regional.manage"] },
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
    { label: "{User_plural}", view: "users.view", create: "users.create", edit: "users.edit", remove: "users.deactivate", extras: ["users.landing_page"] },
    { label: "Roles", view: "roles.view", edit: "roles.manage" },
  ],
  settings: [
    { label: "Settings", view: "settings.view", edit: "settings.manage" },
    { label: "Words", edit: "labels.manage" },
  ],
  monitoring: [
    { label: "Live view", view: "live.view" },
    { label: "Reports", view: "reports.view", extras: ["reports.own_stats", "reports.compare_locations", "reports.export"] },
  ],
  oversight: [
    { label: "Audit log", view: "audit.view", extras: ["audit.export"] },
    { label: "Data requests", edit: "privacy.manage" },
  ],
};

/** Every key a row holds, in column order then extras. */
export const rowKeys = (r: MatrixRow): string[] =>
  [r.view, r.create, r.edit, r.remove, ...(r.extras ?? [])].filter((k): k is string => !!k);

/** Keys in a View column: what "View only" turns on for a module. */
export const VIEW_KEYS: ReadonlySet<string> = new Set(
  Object.values(PERMISSION_MATRIX).flatMap((rows) => rows.map((r) => r.view).filter((k): k is string => !!k)),
);
