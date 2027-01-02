/**
 * The Settings screens (LBIT v6 §8, D-0155). One list drives the Settings menu, the page
 * router, each screen's permission keys and the Settings part of the Role Master grid.
 *
 * Three headings, in this order: Master Settings (screens that are lists of records),
 * Rule Settings (forms of switches and limits) and Audit Trail. Inside each heading the
 * screens sit in groups (the organising style the owner chose on 2026-12-12); the order
 * inside Master Settings is the v6 §8.3 order. Screen and group names are fixed English
 * (v6 §8.2, owner's decision 2026-12-11): a tenant's Terminology changes the words inside
 * pages, never these menu labels.
 *
 * Every screen has `<prefix>.view`; list screens add `.manage` (create and edit) and
 * `.delete` (mark inactive); Organisation Profile, Terminology and Rule Settings screens add
 * `.manage`; Subscription and Audit Trail are view only. `extras` are further keys shown in
 * the grid's Other column.
 */

export type SettingsHead = "master" | "rule" | "audit";
export type ScreenAction = "view" | "manage" | "delete";

export type ScreenIcon =
  | "building-2" | "users" | "languages" | "list" | "megaphone" | "calendar-clock" | "sliders-horizontal" | "message-square"
  | "shield-check" | "landmark" | "credit-card" | "map-pin" | "user" | "type" | "file-text" | "link" | "calendar-x" | "tag"
  | "armchair" | "layout-grid" | "user-round" | "workflow" | "monitor" | "repeat" | "archive" | "list-ordered" | "bell-ring"
  | "log-out" | "calendar-check" | "scroll-text" | "bot" | "list-checks" | "receipt-text";

/** The icons a group tile may use: the Settings menu ships only these to the browser. */
export type GroupIcon = Extract<ScreenIcon,
  | "building-2" | "calendar-clock" | "credit-card" | "landmark" | "languages" | "list" | "map-pin" | "megaphone"
  | "message-square" | "shield-check" | "sliders-horizontal" | "user" | "users">;

export interface ScreenGroup { id: string; head: SettingsHead; name: string; icon: GroupIcon }

export interface SettingsScreen {
  /** The URL segment: /settings/<id>. */
  id: string;
  name: string;
  group: string;
  icon: ScreenIcon;
  /** Permission key prefix: `<prefix>.view`, `<prefix>.manage`, `<prefix>.delete`. */
  prefix: string;
  actions: readonly ScreenAction[];
  /** Further keys that belong to this screen (the grid's Other column). */
  extras: readonly string[];
  /** True when the screen is about the whole organisation (no location selector). */
  organisationLevel: boolean;
  /** One line under the screen title. May carry label placeholders. */
  description: string;
  /** True for a screen only the Super Admin opens: it has no permission keys and no row in the Role Master grid. */
  superAdminOnly?: boolean;
}

export const SETTINGS_HEADS: readonly { id: SettingsHead; name: string }[] = [
  { id: "master", name: "Master Settings" },
  { id: "rule", name: "Rule Settings" },
  { id: "audit", name: "Audit Trail" },
];

export const SCREEN_GROUPS: readonly ScreenGroup[] = [
  { id: "organisation", head: "master", name: "Organisation", icon: "building-2" },
  { id: "people", head: "master", name: "People & Access", icon: "users" },
  { id: "words", head: "master", name: "Words & Templates", icon: "languages" },
  { id: "lists", head: "master", name: "Shared Lists", icon: "list" },
  { id: "queue", head: "master", name: "Queue", icon: "megaphone" },
  { id: "scheduling", head: "master", name: "Scheduling", icon: "calendar-clock" },
  { id: "general-rules", head: "rule", name: "General", icon: "sliders-horizontal" },
  { id: "queue-rules", head: "rule", name: "Queue", icon: "megaphone" },
  { id: "scheduling-rules", head: "rule", name: "Scheduling", icon: "calendar-clock" },
  { id: "messaging-rules", head: "rule", name: "Messaging", icon: "message-square" },
  { id: "compliance", head: "audit", name: "Compliance", icon: "shield-check" },
];

const VE = ["view", "manage"] as const;
const VED = ["view", "manage", "delete"] as const;

export const SETTINGS_SCREENS: readonly SettingsScreen[] = [
  // Master Settings, in the v8.1 §8.3 order.
  { id: "organisation", name: "Organisation Profile", group: "organisation", icon: "landmark", prefix: "organisation", actions: VE, extras: [], organisationLevel: true,
    description: "Who you are: your name, logo, colour, support contact and regional defaults." },
  { id: "subscription", name: "Subscription", group: "organisation", icon: "credit-card", prefix: "subscription", actions: ["view"], extras: [], organisationLevel: true,
    description: "Your plan and this month's usage. To change the plan, ask platform support." },
  { id: "locations", name: "Location Master", group: "organisation", icon: "map-pin", prefix: "locations", actions: VED, extras: ["settings.location_regional.manage"], organisationLevel: true,
    description: "Every {location}. Address, printing and regional options stay inside each {location}." },
  { id: "users", name: "User Master", group: "people", icon: "user", prefix: "users", actions: VED, extras: ["users.landing_page", "users.reset_2fa", "users.no_admin_set_password", "users.no_skip_forced_change"], organisationLevel: false,
    description: "Everyone who signs in: their role, {location_plural}, {counter_plural} and modules." },
  { id: "roles", name: "Role Master", group: "people", icon: "shield-check", prefix: "roles", actions: VED, extras: [], organisationLevel: true,
    description: "What each role may do. Template roles are built in: use one as it is, or copy it and adjust the copy." },
  { id: "templates", name: "Template Master", group: "words", icon: "file-text", prefix: "templates", actions: VE, extras: [], organisationLevel: true,
    description: "Every message text, filtered by type. The delivery log is a tab here." },
  { id: "words", name: "Terminology Master", group: "words", icon: "type", prefix: "terminology", actions: VE, extras: [], organisationLevel: true,
    description: "Rename the words your {person_plural} and {user_plural} see. QuDesk fixes the keys; you change the words." },
  { id: "booking-links", name: "Booking Links", group: "lists", icon: "link", prefix: "booking_links", actions: VED, extras: [], organisationLevel: true,
    description: "Public links where {person_plural} book a {token} themselves." },
  { id: "holidays", name: "Holidays", group: "lists", icon: "calendar-x", prefix: "holidays", actions: VED, extras: [], organisationLevel: true,
    description: "Days one, some or all {location_plural} are closed. No {shift_plural} are made on them." },
  { id: "reasons", name: "Reasons", group: "lists", icon: "list-checks", prefix: "reasons", actions: VED, extras: [], organisationLevel: true,
    description: "What your {user_plural} pick when they cancel something or go past a limit." },
  { id: "letterhead", name: "Letterhead", group: "lists", icon: "receipt-text", prefix: "letterheads", actions: VED, extras: [], organisationLevel: true,
    description: "The top and the bottom of everything that prints." },
  { id: "tags", name: "Tags", group: "lists", icon: "tag", prefix: "tags", actions: VED, extras: [], organisationLevel: true,
    description: "The {tag_plural} everyone can pick from." },
  { id: "halls", name: "Waiting Areas", group: "queue", icon: "armchair", prefix: "halls", actions: VED, extras: [], organisationLevel: false,
    description: "Where {person_plural} wait, how many seats each has and who runs it." },
  { id: "counters", name: "Counters", group: "queue", icon: "layout-grid", prefix: "counters", actions: VED, extras: ["queues.manage"], organisationLevel: false,
    description: "Every {counter} at this {location}, its type and who works there." },
  { id: "providers", name: "Providers", group: "queue", icon: "user-round", prefix: "providers", actions: VED, extras: [], organisationLevel: false,
    description: "The {provider_plural} {person_plural} wait for, their prefix and target time." },
  { id: "pipelines", name: "Pipelines", group: "queue", icon: "workflow", prefix: "pipelines", actions: VED, extras: [], organisationLevel: false,
    description: "Jobs that move through stages until ready." },
  { id: "displays", name: "Displays", group: "queue", icon: "monitor", prefix: "displays", actions: VED, extras: [], organisationLevel: false,
    description: "Paired TVs, their layout, voice and the {counter_plural} they show." },
  { id: "shift-patterns", name: "Shift Patterns", group: "scheduling", icon: "repeat", prefix: "shift_patterns", actions: VED, extras: [], organisationLevel: false,
    description: "Weekly patterns that make {shift_plural} 12 weeks ahead." },
  // Rule Settings.
  { id: "general-rules", name: "General Rules", group: "general-rules", icon: "sliders-horizontal", prefix: "general_rules", actions: VE, extras: [], organisationLevel: false,
    description: "The clock, country, languages, notification channels and two-factor sign-in." },
  // Who may connect is the one "AI assistant (MCP)" tick per role in Role Master (owner, 13 Dec 2026);
  // this screen only lists connections and AI Activity, for the Super Admin.
  { id: "ai-assistant", name: "AI Assistant", group: "general-rules", icon: "bot", prefix: "ai_assistant", actions: [], extras: [], organisationLevel: true,
    superAdminOnly: true,
    description: "Every AI app connected by your {user_plural}, and everything done through them." },
  { id: "data-retention", name: "Data Retention", group: "general-rules", icon: "archive", prefix: "retention", actions: VE, extras: [], organisationLevel: true,
    description: "How long {person} names and mobile numbers are kept." },
  { id: "queue-rules", name: "Queue Rules", group: "queue-rules", icon: "list-ordered", prefix: "queue_rules", actions: VE, extras: [], organisationLevel: false,
    description: "Recalls, move-backs, {returning} {person_plural}, {counter} types and {provider} screens." },
  { id: "prompts-and-warnings", name: "Prompts and Warnings", group: "queue-rules", icon: "bell-ring", prefix: "prompt_rules", actions: VE, extras: [], organisationLevel: false,
    description: "When QuDesk suggests a transfer and warns about a repeat {visit}." },
  { id: "checkout-rules", name: "Checkout Rules", group: "queue-rules", icon: "log-out", prefix: "checkout_rules", actions: VE, extras: [], organisationLevel: false,
    description: "When {visit_plural} close by themselves." },
  { id: "booking-rules", name: "Booking Rules", group: "scheduling-rules", icon: "calendar-check", prefix: "booking_rules", actions: VE, extras: [], organisationLevel: false,
    description: "{Booking_ref} format, same-day gaps and the weekly {shift} upload." },
  { id: "messaging", name: "Messaging", group: "messaging-rules", icon: "message-square", prefix: "messaging", actions: VE, extras: [], organisationLevel: true,
    description: "SMS and WhatsApp connections, channels and automatic messages. wa.me links and printing are always free." },
  // Audit Trail.
  { id: "audit", name: "Audit Trail", group: "compliance", icon: "scroll-text", prefix: "audit", actions: ["view"], extras: ["audit.export", "privacy.manage"], organisationLevel: true,
    description: "Who changed what, and when. Privacy requests are a tab here." },
];

/** Old settings links that moved (earlier revamps and v6); they keep working. */
export const MOVED_SCREENS: Readonly<Record<string, string>> = {
  staff: "users", location: "locations", rules: "queue-rules", privacy: "audit?tab=privacy",
};

/** The Settings week grid of shifts moved to the Shifts board (outside Settings, v6 §8.1). */
export const SHIFTS_MOVED_TO = "/shifts";

export const screenKey = (s: SettingsScreen, a: ScreenAction) => `${s.prefix}.${a}`;
export const screenKeys = (s: SettingsScreen): string[] => [...s.actions.map((a) => screenKey(s, a)), ...s.extras];
/** Keys that let a user see a screen in the menu: its View key (v6 §8.4). */
export const viewKey = (s: SettingsScreen) => screenKey(s, "view");
/** A key no role can hold: a screen that needs it opens only for the Super Admin, who passes every check. */
export const SUPER_ADMIN_ONLY = "super_admin.only";
/** Keys any one of which opens a screen: its View key, and for Audit Trail also privacy.manage
 * (someone who only handles privacy requests reaches them on the Audit Trail's Privacy tab). */
export const openKeys = (s: SettingsScreen): string[] =>
  s.superAdminOnly ? [SUPER_ADMIN_ONLY] : s.id === "audit" ? [viewKey(s), "privacy.manage"] : [viewKey(s)];

export const screenById = (id: string) => SETTINGS_SCREENS.find((s) => s.id === id);
export const groupOf = (s: SettingsScreen) => SCREEN_GROUPS.find((g) => g.id === s.group)!;
export const headOf = (s: SettingsScreen): SettingsHead => groupOf(s).head;

/** Screens a user may open, in menu order (v6 §8.4: only those with View). */
export function visibleScreens(can: (key: string) => boolean): SettingsScreen[] {
  return SETTINGS_SCREENS.filter((s) => openKeys(s).some(can));
}
