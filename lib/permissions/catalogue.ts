/**
 * The static permission catalogue (spec 04 §2, 07 §3.3, decision-log D-0010).
 *
 * Keys are `module.verb`. Every protected server action names the key it needs and the
 * database function checks it again. The super admin (tier 1) holds every permission by
 * definition: it is never stored as rows and is bypassed at the check layer.
 *
 * This file is the source of truth. `supabase/migrations/*_permission_catalogue.sql` is
 * generated from it (`npm run gen:sql`), and a unit test proves they match.
 */

export interface PermissionDef {
  key: string;
  module: string;
  /** Plain description shown on the role editor. May contain label placeholders. */
  description: string;
}

import { REPORT_PERMISSION_DEFS } from "./reports";

const P = (key: string, description: string): PermissionDef => ({ key, module: key.split(".")[0]!, description });

export const PERMISSIONS: readonly PermissionDef[] = [
  // Bookings
  P("bookings.view", "See {booking_plural}"),
  P("bookings.create", "Book a {token}"),
  P("bookings.edit", "Move a {booking}"),
  P("bookings.cancel", "Cancel a {booking}"),
  P("bookings.no_mobile", "Book without a mobile number"),
  // Visits
  P("visits.view", "See today's {visit_plural}"),
  P("visits.create", "Check in"),
  P("visits.walk_in", "Issue {walk_in} {token_plural}"),
  P("visits.checkout", "{Checkout}"),
  P("visits.reprint", "Reprint a {token}"),
  // Calling
  P("calls.create", "Call next on own {counter}"),
  P("calls.manage", "Call any {token} in own {hall_plural}, recall, move back, {missed} list"),
  P("calls.out_of_order", "Call out of order"),
  P("transfers.create", "Move a {person} to another {provider}"),
  P("returning.create", "Mark a {person} as {returning}"),
  P("direct_tokens.create", "Issue a {direct_token}"),
  // Touchpoints and pipelines
  P("touches.create", "Log a {visit} at a {counter_type.touchpoint}"),
  P("orders.create", "Send to a {counter_type.pipeline}"),
  P("orders.advance", "Move {order_plural} through stages"),
  P("orders.otc_token", "Issue a {counter_type.pipeline}-only {token}"),
  // Tags, caps, corrections
  P("tags.assign", "Add and remove {tag_plural}"),
  P("tags.manage", "Edit the {tag} list"),
  P("caps.override", "Override a soft limit with a reason"),
  P("events.correct", "Correct an action after the undo window"),
  // Register
  P("contacts.view", "See {person} names"),
  P("contacts.phone_full", "See full mobile numbers"),
  P("contacts.manage", "Edit and merge {person_plural}"),
  // Setup
  P("locations.view", "See {location} details"),
  P("locations.manage", "Create and edit {location_plural}"),
  P("settings.location_regional.manage", "Change a {location}'s regional settings"),
  P("halls.manage", "Set up {hall_plural}"),
  P("counters.manage", "Set up {counter_plural}"),
  P("queues.manage", "Set up {queue_plural}"),
  P("providers.manage", "Set up {provider_plural}"),
  P("shifts.view", "See {shift_plural}"),
  P("shifts.manage", "Create and edit {shift_plural}, caps and patterns"),
  P("pipelines.manage", "Set up {counter_type.pipeline_plural}"),
  P("displays.manage", "Pair and set up {counter_type.display_plural}"),
  P("booking_links.manage", "Set up {booking} links"),
  P("messaging.manage", "Connect SMS and WhatsApp"),
  P("templates.manage", "Edit message and print templates"),
  // People and access
  P("users.view", "See {user_plural}"),
  P("users.create", "Add {user_plural}"),
  P("users.edit", "Edit {user_plural}, their {location_plural} and {counter_plural}"),
  P("users.deactivate", "Suspend or deactivate {user_plural}"),
  P("users.landing_page", "Set a {user}'s default landing page"),
  P("roles.view", "See roles"),
  P("roles.manage", "Create and edit roles"),
  // Settings and words
  P("settings.view", "See settings"),
  P("settings.manage", "Change settings"),
  P("labels.manage", "Change words"),
  // Monitoring
  P("live.view", "Open the live view"),
  P("reports.view", "Open Today"),
  P("reports.own_stats", "See own statistics"),
  P("reports.compare_locations", "Compare {location_plural}"),
  P("audit.view", "Open the audit log"),
  P("audit.export", "Export the audit log"),
  P("privacy.manage", "Handle data requests"),
  // Reports, one view and one export key each, and the all-reports switch (D-0151)
  ...REPORT_PERMISSION_DEFS.map((d) => P(d.key, d.description)),
];

export type PermissionKey = string;

export const PERMISSION_KEYS: ReadonlySet<string> = new Set(PERMISSIONS.map((p) => p.key));

export const PERMISSION_MODULES: readonly string[] = [...new Set(PERMISSIONS.map((p) => p.module))];
