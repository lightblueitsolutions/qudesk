/**
 * Template roles (spec 04 §1, §3). Organisations copy a template and rename or adjust it.
 * The super admin (tier 1) is not a template: it holds everything by definition.
 * Role names use placeholders so they follow the tenant's words ("{Location} manager").
 */
import { PERMISSION_KEYS } from "./catalogue";
import { REPORT_ORDER, reportKey } from "./reports";

/** Every report, to see or to see and export (D-0151): explicit keys, so reports added later stay off. */
const SEE_REPORTS = REPORT_ORDER.map((id) => reportKey(id, "view"));
const EXPORT_REPORTS = REPORT_ORDER.map((id) => reportKey(id, "export"));

export interface RoleTemplate {
  key: string;
  name: string;
  description: string;
  permissions: readonly string[];
}

const FRONT_DESK = [
  "bookings.view", "bookings.create", "bookings.edit", "bookings.cancel", "bookings.no_mobile",
  "visits.view", "visits.create", "visits.walk_in", "visits.checkout", "visits.reprint",
  "tags.assign", "caps.override", "contacts.view", "contacts.phone_full", "shifts.view",
] as const;

const QUEUE_CONTROL = ["calls.create", "calls.manage", "calls.out_of_order", "transfers.create", "returning.create"] as const;

export const ROLE_TEMPLATES: readonly RoleTemplate[] = [
  {
    key: "branch_manager",
    name: "{Location} manager",
    description: "Settings, {shift_plural}, limits, {user_plural}, {counter_type.display_plural}, words and reports for their {location_plural}; corrections after the undo window.",
    permissions: [
      ...FRONT_DESK, ...QUEUE_CONTROL,
      "orders.create", "orders.advance", "orders.otc_token", "tags.manage", "events.correct",
      // What their own staff hold: nobody manages a person with a right they lack (D-0284, D-0286).
      "direct_tokens.create", "touches.create", "reports.own_stats",
      "locations.view", "settings.location_regional.manage", "halls.view", "halls.manage", "halls.delete",
      "counters.view", "counters.manage", "counters.delete", "queues.manage", "providers.view", "providers.manage", "providers.delete",
      "shifts.manage", "pipelines.view", "pipelines.manage", "pipelines.delete", "displays.view", "displays.manage", "displays.delete",
      "booking_links.view", "booking_links.manage", "booking_links.delete", "holidays.view", "holidays.manage", "holidays.delete",
      "shift_patterns.view", "shift_patterns.manage", "shift_patterns.delete", "tags.view", "tags.delete", "reasons.view", "reasons.manage", "reasons.delete",
      "templates.view", "templates.manage", "letterheads.view", "letterheads.manage", "letterheads.delete", "users.view", "users.manage", "users.delete", "users.landing_page",
      "roles.view", "terminology.view", "terminology.manage",
      "general_rules.view", "general_rules.manage", "retention.view", "queue_rules.view", "queue_rules.manage",
      "prompt_rules.view", "prompt_rules.manage", "checkout_rules.view", "checkout_rules.manage", "booking_rules.view", "booking_rules.manage",
      "live.view", "reports.view", "reports.compare_locations", ...SEE_REPORTS, ...EXPORT_REPORTS,
    ],
  },
  { key: "front_desk", name: "{Counter_type.front_desk}", description: "Book, check in, {walk_in_plural}, {checkout}, reprint, {tag_plural}.", permissions: [...FRONT_DESK] },
  {
    key: "front_desk_queue",
    name: "{Counter_type.front_desk} with queue control",
    description: "{Counter_type.front_desk}, plus calling, recalls, move back, {missed} list, transfers and {returning} for their {hall_plural}.",
    permissions: [...FRONT_DESK, ...QUEUE_CONTROL],
  },
  {
    key: "provider",
    name: "{Provider}",
    description: "Own {counter} only: call next, call again, move back, {direct_token}, {tag_plural}, own statistics.",
    permissions: ["calls.create", "direct_tokens.create", "tags.assign", "contacts.view", "reports.own_stats", "visits.view"],
  },
  {
    key: "touchpoint",
    name: "{Counter_type.touchpoint} staff",
    description: "Log a {visit}; reprint and book a future {token} where the {counter} allows it.",
    permissions: ["touches.create", "visits.view", "visits.reprint", "bookings.view", "bookings.create", "contacts.view", "shifts.view"],
  },
  {
    key: "pipeline_entry",
    name: "{Counter_type.pipeline} entry",
    description: "Find a {token}, send it into a {counter_type.pipeline}, issue a {counter_type.pipeline}-only {token}.",
    permissions: ["orders.create", "orders.otc_token", "visits.view", "contacts.view"],
  },
  {
    key: "pipeline_stage",
    name: "{Counter_type.pipeline} stage",
    description: "Start, move and mark {order_plural} ready; collected; reprint the {pickup_slip}.",
    permissions: ["orders.advance", "visits.view", "contacts.view"],
  },
  {
    key: "viewer",
    name: "Viewer",
    description: "Reports and the live view, read only, with no names or phone numbers.",
    permissions: ["live.view", "reports.view", "reports.compare_locations", ...SEE_REPORTS],
  },
];

for (const t of ROLE_TEMPLATES) for (const p of t.permissions) if (!PERMISSION_KEYS.has(p)) throw new Error(`Template ${t.key} uses unknown permission ${p}`);
