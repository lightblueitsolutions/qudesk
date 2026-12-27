/**
 * How the role editor presents the permission catalogue (D-0109): permissions grouped into
 * areas a manager recognises, each with a plain-language explanation, the permissions it
 * needs first, and a "sensitive" mark for the ones the owner watches remotely (the data
 * discipline report, phones, corrections, access control). Pure data and functions: the
 * same closure runs in the editor, in the server action and in the unit tests.
 *
 * Strings carry label placeholders and are resolved with the tenant's words at render time.
 */
import { PERMISSIONS, PERMISSION_KEYS } from "./catalogue";
import { ALL_REPORTS_KEY, REPORT_PERMISSION_KEYS, REPORT_ORDER, reportKey } from "./reports";
import { SETTINGS_SCREENS, screenKey } from "../settings/screens";

export type GroupIcon =
  | "calendar" | "door-open" | "megaphone" | "route" | "shield-alert" | "book-user"
  | "building" | "users" | "sliders" | "chart-column" | "scroll-text";

export interface PermissionGroupDef {
  id: string;
  title: string;
  summary: string;
  icon: GroupIcon;
  keys: readonly string[];
}

export const PERMISSION_GROUPS: readonly PermissionGroupDef[] = [
  {
    id: "bookings", title: "{Booking_plural}", icon: "calendar",
    summary: "Booking {token_plural} ahead of the day and changing them.",
    keys: ["bookings.view", "bookings.create", "bookings.edit", "bookings.cancel", "bookings.no_mobile"],
  },
  {
    id: "arrival", title: "Check-in and {checkout}", icon: "door-open",
    summary: "The front desk: arrivals, {walk_in_plural}, reprints and the end of a {visit}.",
    keys: ["visits.view", "visits.create", "visits.walk_in", "visits.checkout", "visits.reprint"],
  },
  {
    id: "calling", title: "Calling and {queue_plural}", icon: "megaphone",
    summary: "Calling {token_plural} to a {counter} and moving {person_plural} between {queue_plural}.",
    keys: ["calls.create", "calls.manage", "calls.out_of_order", "transfers.create", "returning.create", "direct_tokens.create"],
  },
  {
    id: "stops", title: "{Counter_type.touchpoint_plural} and {counter_type.pipeline_plural}", icon: "route",
    summary: "Extra stops after the main {service}, and jobs that move through stages until ready.",
    keys: ["touches.create", "orders.create", "orders.advance", "orders.otc_token"],
  },
  {
    id: "control", title: "{Tag_plural}, limits and corrections", icon: "shield-alert",
    summary: "Exceptions to the normal flow. Every use is recorded and shows in the data discipline report.",
    keys: ["tags.assign", "tags.view", "tags.manage", "tags.delete", "caps.override", "events.correct"],
  },
  {
    id: "register", title: "{Person} details", icon: "book-user",
    summary: "Names and mobile numbers of {person_plural}.",
    keys: ["contacts.view", "contacts.phone_full", "contacts.manage"],
  },
  {
    id: "setup", title: "{Location} setup", icon: "building",
    summary: "How each {location} is built: {hall_plural}, {counter_plural}, {provider_plural}, {shift_plural} and {counter_type.display_plural}.",
    keys: [
      "locations.view", "locations.manage", "locations.delete", "settings.location_regional.manage",
      "halls.view", "halls.manage", "halls.delete", "counters.view", "counters.manage", "counters.delete", "queues.manage",
      "providers.view", "providers.manage", "providers.delete", "shifts.view", "shifts.manage",
      "pipelines.view", "pipelines.manage", "pipelines.delete", "displays.view", "displays.manage", "displays.delete",
      "booking_links.view", "booking_links.manage", "booking_links.delete", "holidays.view", "holidays.manage", "holidays.delete", "reasons.view", "reasons.manage", "reasons.delete", "letterheads.view", "letterheads.manage", "letterheads.delete",
      "shift_patterns.view", "shift_patterns.manage", "shift_patterns.delete",
      "messaging.view", "messaging.manage", "templates.view", "templates.manage",
    ],
  },
  {
    id: "access", title: "{User_plural} and roles", icon: "users",
    summary: "Who signs in, what they may do and where they start.",
    keys: ["users.view", "users.manage", "users.delete", "users.landing_page", "users.reset_2fa", "users.no_admin_set_password", "users.no_skip_forced_change", "roles.view", "roles.manage", "roles.delete"],
  },
  {
    id: "settings", title: "Settings and words", icon: "sliders",
    summary: "The {organisation} profile, subscription, words and every Rule Settings screen.",
    keys: [
      "organisation.view", "organisation.manage", "subscription.view", "terminology.view", "terminology.manage",
      "general_rules.view", "general_rules.manage", "retention.view", "retention.manage", "queue_rules.view", "queue_rules.manage",
      "prompt_rules.view", "prompt_rules.manage", "checkout_rules.view", "checkout_rules.manage", "booking_rules.view", "booking_rules.manage",
    ],
  },
  {
    id: "monitoring", title: "Live view and reports", icon: "chart-column",
    summary: "Watching the day and reading what happened.",
    keys: ["live.view", "reports.view", "reports.own_stats", "reports.compare_locations", ...REPORT_PERMISSION_KEYS],
  },
  {
    id: "oversight", title: "Audit and privacy", icon: "scroll-text",
    summary: "The record of every change, and requests from {person_plural} about their data.",
    keys: ["audit.view", "audit.export", "privacy.manage"],
  },
];

/**
 * The one permission area that is not a module (D-0138): its keys, including the data
 * discipline ones, follow the role alone. Every other group is a module a user can have
 * switched on or off; the database mirrors this in private.permission_module.
 */
export const ROLE_ONLY_GROUP = "control";

/** A longer explanation shown under each permission. */
const screenHelp = (name: string, a: string, list: boolean) =>
  a === "view" ? `Open ${name} in Settings.`
    : a === "delete" ? `Mark records on ${name} inactive. Nothing is erased.`
      : list ? `Add and change records on ${name}.` : `Change ${name}.`;

export const PERMISSION_HELP: Readonly<Record<string, string>> = {
  // Defaults for every Settings screen key (v6 §8.5); the lines below override them.
  ...Object.fromEntries(SETTINGS_SCREENS.flatMap((sc) => sc.actions.map((a) => [screenKey(sc, a), screenHelp(sc.name, a, sc.actions.includes("delete"))]))),
  "bookings.view": "Open the {booking_plural} screen and see who is booked for each {shift}.",
  "bookings.create": "Book a {token} for a future time or for later today.",
  "bookings.edit": "Move a {booking} to another time, {shift} or {provider}.",
  "bookings.cancel": "Cancel a {booking}. The {token} number is never reused.",
  "bookings.no_mobile": "Book a {person} who gives no mobile number. Each one is counted against the {user} in the data discipline report.",
  "visits.view": "See today's {visit_plural} and their {token_plural}.",
  "visits.create": "Check in a {person} who arrives for a {booking}.",
  "visits.walk_in": "Give a {token} to someone who arrives without a {booking}.",
  "visits.checkout": "End a {visit} when the {person} leaves.",
  "visits.reprint": "Print a {token} again.",
  "calls.create": "Press Call next on their own {counter}.",
  "calls.manage": "Call any {token} in the {hall_plural} they run, recall, move back and handle the {missed} list.",
  "calls.out_of_order": "Call a {token} ahead of its turn. Each use is recorded.",
  "transfers.create": "Move a waiting {person} to another {provider}'s {queue}.",
  "returning.create": "Put a {person} who stepped out back into the {queue} as {returning}.",
  "direct_tokens.create": "Give a {direct_token} to someone straight from their own {counter}.",
  "touches.create": "Log that a {person} visited a {counter_type.touchpoint}, with one tap.",
  "orders.create": "Start a job in a {counter_type.pipeline} for a {token}.",
  "orders.advance": "Move jobs from stage to stage, mark them ready and collected.",
  "orders.otc_token": "Issue a {token} only for a {counter_type.pipeline}, without a main {service}.",
  "tags.assign": "Add or remove {tag_plural} on a {visit}.",
  "tags.manage": "Change the list of {tag_plural} everyone can pick from.",
  "caps.override": "Go past a soft limit after giving a reason. Hard limits still refuse.",
  "events.correct": "Fix an action after its 60-second undo has passed. The original stays in the record.",
  "contacts.view": "See {person} names. Without this, only {token} numbers show.",
  "contacts.phone_full": "See whole mobile numbers. Without this, only the last 4 digits show.",
  "contacts.manage": "Edit and merge {person} records.",
  "locations.view": "See each {location}'s details.",
  "locations.manage": "Add {location_plural} and change their name, address and logo.",
  "locations.delete": "Mark a {location} inactive: it leaves every list and screen, its records stay. Needs every {location} in scope.",
  "settings.location_regional.manage": "Change a {location}'s time zone, day start, formats and country.",
  "halls.manage": "Add and change {hall_plural}.",
  "counters.manage": "Add and change {counter_plural}, and open any {counter}'s workspace.",
  "queues.manage": "Set up {queue_plural}.",
  "providers.manage": "Add {provider_plural} and their {service_plural}.",
  "shifts.view": "See the {shift} plan on the {shift_plural} board.",
  "shifts.manage": "Plan {shift_plural} and their limits on the {shift_plural} board.",
  "pipelines.manage": "Set up {counter_type.pipeline_plural} and their stages.",
  "displays.manage": "Pair TVs, choose their layout and voice, and preview them.",
  "booking_links.manage": "Create public {booking} links and switch the one-time code on or off.",
  "messaging.manage": "Connect SMS and WhatsApp accounts and change automatic messages. These cost money per message.",
  "templates.manage": "Change the wording of messages and printed slips.",
  "holidays.manage": "Add days a {location} is closed.",
  "shift_patterns.manage": "Create and change weekly {shift} patterns.",
  "users.view": "See the list of {user_plural}, their roles and {location_plural}.",
  "users.manage": "Add {user_plural} and change their details, role, {location_plural} and {counter_plural}. They can only be given roles that hold no more than the person adding them.",
  "users.delete": "Suspend a {user} or mark them inactive. Their sessions end at once.",
  "users.landing_page": "Choose the page a {user} opens after signing in.",
  "users.reset_2fa": "Take away a {user}'s authenticator app and remembered computers after they lost their phone. They are signed out everywhere and set it up again. Never their own.",
  "users.no_admin_set_password": "A limit: when ticked, this role can only send an invite link; it cannot type a {user}'s password.",
  "users.no_skip_forced_change": "A limit: when ticked, \"Must change password at first sign-in\" stays on for every password this role sets.",
  "roles.view": "See roles and what each one allows.",
  "roles.manage": "Create and change roles. Nobody can give a role more than they hold themselves.",
  "roles.delete": "Mark roles inactive.",
  "organisation.manage": "Change the {organisation}'s name, logo, colour, support contact and regional defaults.",
  "subscription.view": "See the plan and this month's usage. To change the plan, ask platform support.",
  "terminology.manage": "Rename the words everyone sees, such as {token} or {counter}.",
  "live.view": "Watch every {queue} and {hall} as it happens.",
  "reports.view": "Open Today, the day so far at their {location}.",
  "reports.own_stats": "See their own numbers on their {counter} screen.",
  "reports.compare_locations": "Put {location_plural} side by side in reports.",
  "audit.view": "Read the record of every change made by {user_plural}.",
  "audit.export": "Download the audit log.",
  "privacy.manage": "Handle data requests and removals from {person_plural}.",
  [ALL_REPORTS_KEY]: "Every report, view and export, including reports added to QuDesk later.",
  ...Object.fromEntries(REPORT_ORDER.flatMap((id) => [
    [reportKey(id, "view"), "Open this report for their {location_plural}."],
    [reportKey(id, "export"), "Download this report as a spreadsheet. Exports never include names or mobile numbers."],
  ])),
};

/** Permissions the owner watches: they bend the normal flow, reveal personal data or control access. */
export const SENSITIVE: ReadonlySet<string> = new Set([
  "bookings.no_mobile", "calls.out_of_order", "caps.override", "events.correct", "contacts.phone_full", "contacts.manage",
  "messaging.manage", "users.manage", "users.delete", "users.reset_2fa", "roles.manage", "locations.delete", "audit.export", "privacy.manage", "organisation.manage",
  ...REPORT_ORDER.map((id) => reportKey(id, "export")),
]);

/** Each permission needs these to be useful; the editor ticks them along, and saving adds them. */
export const PERMISSION_NEEDS: Readonly<Record<string, readonly string[]>> = {
  "bookings.create": ["bookings.view"],
  "bookings.edit": ["bookings.view"],
  "bookings.cancel": ["bookings.view"],
  "bookings.no_mobile": ["bookings.create"],
  "visits.create": ["visits.view"],
  "visits.walk_in": ["visits.view"],
  "visits.checkout": ["visits.view"],
  "visits.reprint": ["visits.view"],
  "contacts.phone_full": ["contacts.view"],
  "contacts.manage": ["contacts.view"],
  "settings.location_regional.manage": ["locations.view"],
  "shifts.manage": ["shifts.view"],
  "users.landing_page": ["users.view"],
  "users.reset_2fa": ["users.view"],
  "users.no_admin_set_password": ["users.manage"],
  "users.no_skip_forced_change": ["users.manage"],
  "queues.manage": ["counters.view"],
  // Every Settings screen: Create & edit and Delete need View (v6 §8.6).
  ...Object.fromEntries(SETTINGS_SCREENS.flatMap((sc) => sc.actions.filter((a) => a !== "view").map((a) => [screenKey(sc, a), [screenKey(sc, "view")]]))),
  "reports.compare_locations": ["reports.view"],
  "audit.export": ["audit.view"],
  ...Object.fromEntries(REPORT_ORDER.map((id) => [reportKey(id, "export"), [reportKey(id, "view")]])),
};

/** Adds every permission the given ones need, recursively. Unknown keys are dropped. */
export function withNeeds(keys: Iterable<string>): string[] {
  const out = new Set<string>();
  const add = (k: string) => {
    if (!PERMISSION_KEYS.has(k) || out.has(k)) return;
    out.add(k);
    for (const n of PERMISSION_NEEDS[k] ?? []) add(n);
  };
  for (const k of keys) add(k);
  return PERMISSIONS.map((p) => p.key).filter((k) => out.has(k));
}

/** Removing a permission also removes every permission that needs it. */
export function withoutDependents(keys: Iterable<string>, removed: string): string[] {
  const gone = new Set([removed]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [k, needs] of Object.entries(PERMISSION_NEEDS)) {
      if (!gone.has(k) && needs.some((n) => gone.has(n))) { gone.add(k); grew = true; }
    }
  }
  return [...keys].filter((k) => !gone.has(k));
}

/** The permissions that need `key`, directly or through another (shown as "Also removes ..."). */
export function dependentsOf(key: string): string[] {
  const all = PERMISSIONS.map((p) => p.key);
  const kept = new Set(withoutDependents(all, key));
  return all.filter((k) => k !== key && !kept.has(k));
}

export type LocationScope = "assigned" | "all";

export interface RoleSummaryLine { group: string; title: string; held: number; total: number; keys: string[] }

/** Per-group counts for the "what this role can do" summary and the comparison view. */
export function summarise(keys: Iterable<string>): RoleSummaryLine[] {
  const held = new Set(keys);
  return PERMISSION_GROUPS.map((g) => ({
    group: g.id, title: g.title, total: g.keys.length,
    held: g.keys.filter((k) => held.has(k)).length,
    keys: g.keys.filter((k) => held.has(k)),
  }));
}
