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
  P("caps.override", "Override a soft limit with a reason"),
  P("events.correct", "Correct an action after the undo window"),
  // Register
  P("contacts.view", "See {person} names"),
  P("contacts.phone_full", "See full mobile numbers"),
  P("contacts.manage", "Edit and merge {person_plural}"),
  // Shifts board (day-to-day, outside Settings)
  P("shifts.view", "See {shift_plural}"),
  P("shifts.manage", "Plan {shift_plural} and their limits on the {shift_plural} board"),
  // Settings screens (LBIT v6 §8.5, D-0155): <screen>.view, .manage (create and edit), .delete (mark inactive)
  P("organisation.view", "See the {organisation} profile"),
  P("organisation.manage", "Edit the {organisation} profile"),
  P("subscription.view", "See the subscription and usage"),
  P("locations.view", "See {location} details"),
  P("locations.manage", "Create and edit {location_plural}"),
  P("locations.delete", "Mark {location_plural} inactive"),
  P("settings.location_regional.manage", "Change a {location}'s regional settings"),
  P("users.view", "See {user_plural}"),
  P("users.manage", "Add and edit {user_plural}, their {location_plural} and {counter_plural}"),
  P("users.delete", "Suspend or mark {user_plural} inactive"),
  P("users.landing_page", "Set a {user}'s default landing page"),
  P("users.reset_2fa", "Reset a {user}'s two-factor sign-in"),
  // Behaviour limits (v6.1 §5.2, §6.1): ticking one removes an ability. Never ticked by Full access.
  P("users.no_admin_set_password", "Limit: cannot set a {user}'s password directly"),
  P("users.no_skip_forced_change", "Limit: cannot turn off \"Must change password at first sign-in\""),
  P("roles.view", "See roles"),
  P("roles.manage", "Create and edit roles"),
  P("roles.delete", "Mark roles inactive"),
  P("terminology.view", "See the words"),
  P("terminology.manage", "Change words"),
  P("templates.view", "See message templates and the delivery log"),
  P("templates.manage", "Edit message and print templates"),
  P("booking_links.view", "See {booking} links"),
  P("booking_links.manage", "Set up {booking} links"),
  P("booking_links.delete", "Remove {booking} links"),
  P("holidays.view", "See holidays"),
  P("holidays.manage", "Add holidays"),
  P("holidays.delete", "Remove holidays"),
  P("reasons.view", "See the reasons"),
  P("reasons.manage", "Edit the reasons"),
  P("reasons.delete", "Mark reasons inactive"),
  P("letterheads.view", "See the letterheads"),
  P("letterheads.manage", "Edit the letterheads"),
  P("letterheads.delete", "Remove a {location}'s own letterhead"),
  P("tags.view", "See the {tag} list"),
  P("tags.manage", "Edit the {tag} list"),
  P("tags.delete", "Mark {tag_plural} inactive"),
  P("halls.view", "See {hall_plural}"),
  P("halls.manage", "Set up {hall_plural}"),
  P("halls.delete", "Mark {hall_plural} inactive"),
  P("counters.view", "See {counter_plural}"),
  P("counters.manage", "Set up {counter_plural}"),
  P("counters.delete", "Mark {counter_plural} inactive"),
  P("queues.manage", "Set up {queue_plural}"),
  P("providers.view", "See {provider_plural}"),
  P("providers.manage", "Set up {provider_plural}"),
  P("providers.delete", "Mark {provider_plural} inactive"),
  P("pipelines.view", "See {counter_type.pipeline_plural}"),
  P("pipelines.manage", "Set up {counter_type.pipeline_plural}"),
  P("pipelines.delete", "Mark {counter_type.pipeline_plural} inactive"),
  P("displays.view", "See {counter_type.display_plural}"),
  P("displays.manage", "Pair and set up {counter_type.display_plural}"),
  P("displays.delete", "Remove {counter_type.display_plural}"),
  P("shift_patterns.view", "See {shift} patterns"),
  P("shift_patterns.manage", "Create and edit {shift} patterns"),
  P("shift_patterns.delete", "Remove {shift} patterns"),
  P("general_rules.view", "See General Rules"),
  P("general_rules.manage", "Change General Rules"),
  P("retention.view", "See Data Retention"),
  P("retention.manage", "Change Data Retention"),
  P("queue_rules.view", "See Queue Rules"),
  P("queue_rules.manage", "Change Queue Rules"),
  P("prompt_rules.view", "See Prompts and Warnings"),
  P("prompt_rules.manage", "Change Prompts and Warnings"),
  P("checkout_rules.view", "See Checkout Rules"),
  P("checkout_rules.manage", "Change Checkout Rules"),
  P("booking_rules.view", "See Booking Rules"),
  P("booking_rules.manage", "Change Booking Rules"),
  P("messaging.view", "See Messaging"),
  P("messaging.manage", "Connect SMS and WhatsApp and change automatic messages"),
  // Monitoring
  P("live.view", "Open the live view"),
  P("reports.view", "Open Today"),
  P("reports.own_stats", "See own statistics"),
  P("reports.compare_locations", "Compare {location_plural}"),
  P("audit.view", "Open the Audit Trail"),
  P("audit.export", "Export the Audit Trail"),
  P("privacy.manage", "Handle data requests"),
  // Reports, one view and one export key each, and the all-reports switch (D-0151)
  ...REPORT_PERMISSION_DEFS.map((d) => P(d.key, d.description)),
];

export type PermissionKey = string;

/**
 * Behaviour limits (v6.1 §6.1): phrased as a limit, ticking one removes ability. Full access never
 * ticks them, and a Super Admin is never limited (the check layer allows everything).
 */
export const BEHAVIOUR_LIMITS: ReadonlySet<string> = new Set(["users.no_admin_set_password", "users.no_skip_forced_change"]);

/** A limit applies to a non-Super Admin whose role holds it. */
export const hasLimit = (permissions: readonly string[] | ReadonlySet<string>, isSuperAdmin: boolean, key: string): boolean =>
  !isSuperAdmin && (permissions instanceof Set ? permissions.has(key) : (permissions as readonly string[]).includes(key));

export const PERMISSION_KEYS: ReadonlySet<string> = new Set(PERMISSIONS.map((p) => p.key));

export const PERMISSION_MODULES: readonly string[] = [...new Set(PERMISSIONS.map((p) => p.module))];
