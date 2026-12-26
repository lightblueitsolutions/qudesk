/**
 * The settings registry (spec 05 §4). Every tenant customisation is one entry here.
 *
 * - `ref` is the row in 05 §1 ("#34") or §2 ("§2:<name>"), or an owner-approved addition
 *   ("owner:<decision>"). A unit test checks the registry against 05 exactly.
 * - `fixed: true` rows are fixed behaviour: they exist so the value lives in one place in
 *   code, but no level may store a value for them and no form shows them.
 * - Values are resolved from the most specific level to the least: user / shift / counter /
 *   display / pipeline / hall / provider, then location, then organisation, then default.
 * - `needsConnection` settings are refused by the server until a messaging connection exists.
 *
 * Source of truth for the `setting_definitions` table (generated SQL, see scripts/gen-sql.ts).
 */

export type SettingLevel =
  | "organisation" | "location" | "role" | "user" | "shift" | "counter" | "display" | "pipeline" | "hall" | "provider" | "booking_link";

export type SettingType =
  | { kind: "boolean" }
  | { kind: "integer"; min: number; max: number; unit?: "minutes" | "hours" | "seconds" | "days" | "places" | "times" | "percent" | "years" | "hour" }
  | { kind: "enum"; options: readonly string[] }
  | { kind: "text"; maxLength: number }
  | { kind: "template"; maxLength: number }
  | { kind: "json" };

export interface SettingDef {
  key: string;
  ref: string;
  title: string;
  type: SettingType;
  default: unknown;
  levels: readonly SettingLevel[];
  fixed?: boolean;
  needsConnection?: boolean;
  /** "table.column" when the value is a column (or join table) of a record, edited on that record's form (D-0027). */
  storedOn?: string;
  permission: string;
  /** Nothing reads it yet, so no form shows it (D-0386). */
  hidden?: boolean;
}

const B = { kind: "boolean" } as const;
const int = (min: number, max: number, unit?: Extract<SettingType, { kind: "integer" }>["unit"]): SettingType => ({ kind: "integer", min, max, unit });
const en = (...options: string[]): SettingType => ({ kind: "enum", options });
const tpl: SettingType = { kind: "template", maxLength: 1000 };


export const SETTINGS: readonly SettingDef[] = [
  // ---- 05 §1: the 67 ----
  { key: "booking.book_button_roles", ref: "#1", title: "Which {user_plural} get the Book {token} button", type: { kind: "json" }, default: "role_permission:bookings.create", levels: [], fixed: true, permission: "roles.manage" },
  { key: "shifts.spreadsheet_upload", ref: "#2", title: "Weekly {shift} upload by spreadsheet", type: B, default: true, levels: ["location"], permission: "booking_rules.manage" },
  { key: "shifts.times_per_day", ref: "#3", title: "{Provider} {shift} times per day", type: { kind: "json" }, default: "from_pattern", levels: ["shift"], storedOn: "shifts.starts_at", permission: "shifts.manage" },
  { key: "booking.reference_format", ref: "#4", title: "{Booking_ref} format", type: { kind: "json" }, default: { prefix: "BK", date: "MMDD", sequenceDigits: 3 }, levels: ["organisation"], permission: "booking_rules.manage" },
  { key: "messages.booking_reference_template", ref: "#5", title: "WhatsApp template for the {booking_ref}", type: tpl, default: "provided", levels: ["organisation", "location"], permission: "templates.manage" },
  { key: "booking.no_mobile_countdown_seconds", ref: "#6", title: "No-mobile booking countdown", type: int(10, 10, "seconds"), default: 10, levels: [], fixed: true, permission: "booking_rules.manage" },
  { key: "halls.name", ref: "#7", title: "{Hall} names", type: { kind: "text", maxLength: 60 }, default: "label:hall", levels: ["hall"], storedOn: "halls.name", permission: "halls.manage" },
  { key: "counters.name", ref: "#8", title: "{Counter_type.service} names", type: { kind: "text", maxLength: 60 }, default: "Counter {n}", levels: ["counter"], storedOn: "counters.name", permission: "counters.manage" },
  { key: "halls.multiple", ref: "#9", title: "Multiple {hall_plural}", type: B, default: true, levels: [], fixed: true, permission: "queue_rules.manage" },
  { key: "halls.operator_halls", ref: "#10", title: "Which {queue_operator_plural} run which {hall_plural}", type: { kind: "json" }, default: "all_halls", levels: ["user"], storedOn: "user_halls", permission: "users.manage" },
  { key: "shifts.hall", ref: "#11", title: "Which {hall} a {provider} sits in, per day", type: { kind: "json" }, default: "counter_default_hall", levels: ["shift"], storedOn: "shifts.hall_id", permission: "shifts.manage" },
  { key: "shifts.walkin_cap", ref: "#12", title: "{Walk_in} limit per {provider} per {shift}", type: int(0, 999), default: null, levels: ["shift"], storedOn: "shifts.walkin_cap", permission: "shifts.manage" },
  { key: "shifts.prebook_cap", ref: "#13", title: "Pre-booking limit per {provider} per {shift}", type: int(0, 999), default: null, levels: ["shift"], storedOn: "shifts.prebook_cap", permission: "shifts.manage" },
  { key: "shifts.cap_block", ref: "#14", title: "Hard or soft block on each limit", type: en("hard", "soft"), default: "soft", levels: ["shift"], storedOn: "shifts.prebook_block", permission: "shifts.manage" },
  { key: "halls.seats", ref: "#15", title: "Seat count per {hall}", type: int(1, 2000), default: 30, levels: ["hall"], storedOn: "halls.seats", permission: "halls.manage" },
  { key: "provider.show_hall_occupancy", ref: "#16", title: "Show {hall} occupancy to {provider_plural}", type: B, default: false, levels: ["location"], permission: "queue_rules.manage" },
  { key: "provider.show_other_waiting", ref: "#17", title: "Show other {provider_plural}' waiting counts to a {provider}", type: B, default: false, levels: ["provider"], permission: "providers.manage" },
  { key: "occupancy.band_starts", ref: "#18", title: "Occupancy % where each colour starts", type: { kind: "json" }, default: [10, 40, 70, 100], levels: [], fixed: true, permission: "queue_rules.manage" },
  { key: "occupancy.band_colours", ref: "#19", title: "Occupancy colours", type: { kind: "json" }, default: ["green", "blue", "amber", "red", "black"], levels: [], fixed: true, permission: "queue_rules.manage" },
  { key: "provider.can_hard_block_walkins", ref: "#20", title: "{Provider} can hard-block {walk_in_plural} themselves", type: B, default: false, levels: [], fixed: true, permission: "queue_rules.manage" },
  { key: "provider.can_message_operators", ref: "#21", title: "{Provider} can message {queue_operator_plural}", type: B, default: true, levels: ["location"], permission: "queue_rules.manage" },
  { key: "display.layout", ref: "#22", title: "TV layout", type: en("calls_next_five", "columns_per_counter", "calls_only", "pipeline_board"), default: "calls_next_five", levels: ["display"], storedOn: "displays.layout", permission: "displays.manage" },
  { key: "counters.create_types", ref: "#23", title: "Create {counter_plural} of each type", type: { kind: "json" }, default: "all_types", levels: ["location"], permission: "queue_rules.manage" },
  { key: "users.counter_assignments", ref: "#24", title: "Assign {user_plural} to {counter_plural}", type: { kind: "json" }, default: [], levels: ["user"], storedOn: "user_counters", permission: "users.manage" },
  { key: "display.counters", ref: "#25", title: "Attach TVs to {counter_plural}", type: { kind: "json" }, default: [], levels: ["display"], storedOn: "display_counters", permission: "displays.manage" },
  { key: "counters.call_by", ref: "#26", title: "Who can call", type: en("provider", "operator", "both"), default: "both", levels: ["counter"], storedOn: "counters.call_by", permission: "counters.manage" },
  { key: "provider.own_counter_only", ref: "#27", title: "{Provider} calls only on their own {counter}", type: B, default: true, levels: [], fixed: true, permission: "queue_rules.manage" },
  { key: "queue.recall_limit", ref: "#28", title: "Recalls before a {token} moves back (N)", type: int(1, 10, "times"), default: 3, levels: ["location"], permission: "queue_rules.manage" },
  { key: "queue.moveback_places", ref: "#29", title: "Places a {token} moves back (K)", type: int(1, 20, "places"), default: 3, levels: ["location"], permission: "queue_rules.manage" },
  { key: "queue.moveback_cycles", ref: "#30", title: "Move-back rounds before {missed} (M)", type: int(1, 10, "times"), default: 2, levels: ["location"], permission: "queue_rules.manage" },
  { key: "queue.grace_minutes", ref: "#31", title: "Grace time before Call next returns to the centre", type: int(3, 3, "minutes"), default: 3, levels: [], fixed: true, permission: "queue_rules.manage" },
  { key: "touchpoint.can_book", ref: "#32", title: "{Counter_type.touchpoint_plural} can book future {token_plural}", type: B, default: true, levels: ["counter"], permission: "counters.manage" },
  { key: "touchpoint.can_walk_in", ref: "#33", title: "{Counter_type.touchpoint_plural} can issue {walk_in} {token_plural}", type: B, default: false, levels: [], fixed: true, permission: "queue_rules.manage" },
  { key: "booking.same_day_buffer_minutes", ref: "#34", title: "Same-day {booking_plural} close this long before the {shift} ends", type: int(0, 240, "minutes"), default: 30, levels: ["location"], permission: "booking_rules.manage" },
  { key: "queue.returning_places", ref: "#35", title: "Where a {returning} {person} is inserted (P)", type: int(0, 20, "places"), default: 2, levels: ["location"], permission: "queue_rules.manage" },
  { key: "prompts.wait_gap_minutes", ref: "#36", title: "Wait-gap transfer prompt (X)", type: int(5, 240, "minutes"), default: 30, levels: ["location"], permission: "prompt_rules.manage" },
  { key: "prompts.overrun_enabled", ref: "#37", title: "Overrun transfer prompt", type: B, default: true, levels: ["location"], permission: "prompt_rules.manage" },
  { key: "shifts.overrun_minutes", ref: "#38", title: "Minutes past {shift} end before the overrun prompt", type: int(0, 240, "minutes"), default: 15, levels: ["shift"], storedOn: "shifts.overrun_minutes", permission: "shifts.manage" },
  { key: "guard.same_provider_days", ref: "#39", title: "Last-visit warning: days since a {visit} to the same {provider} (D1)", type: int(1, 365, "days"), default: 7, levels: ["organisation"], permission: "prompt_rules.manage" },
  { key: "guard.countdown_seconds", ref: "#40", title: "Last-visit warning countdown", type: int(5, 5, "seconds"), default: 5, levels: [], fixed: true, permission: "prompt_rules.manage" },
  { key: "guard.other_provider_days", ref: "#41", title: "Warning when moving to a {provider} seen within D2 days", type: int(1, 365, "days"), default: 30, levels: ["organisation"], permission: "prompt_rules.manage" },
  { key: "pipeline.entry_sees_trail", ref: "#42", title: "{Counter_type.pipeline} entry sees today's {visit} trail", type: B, default: true, levels: ["counter"], permission: "counters.manage" },
  { key: "pipeline.entry_sees_last_visits", ref: "#43", title: "{Counter_type.pipeline} entry sees last {visit_plural} and {provider}", type: B, default: true, levels: ["counter"], permission: "counters.manage" },
  { key: "pipeline.stages_on_screen", ref: "#44", title: "Which stages show on the {counter_type.pipeline} screen", type: { kind: "json" }, default: "all", levels: [], fixed: true, permission: "queue_rules.manage" },
  { key: "display.hide_first_stage", ref: "#45", title: "Hide the first stage column on the TV", type: B, default: false, levels: ["display"], storedOn: "displays.hide_first_stage", permission: "displays.manage" },
  { key: "display.pipelines_share_tv", ref: "#46", title: "{Counter_type.pipeline} {counter_plural} share one TV", type: B, default: true, levels: ["display"], permission: "displays.manage" },
  { key: "pipeline.ready_on_tv_minutes", ref: "#47", title: "How long {ready} stays on the TV", type: int(1, 60, "minutes"), default: 3, levels: ["pipeline"], permission: "pipelines.manage" },
  { key: "counters.reprint_allowed", ref: "#48", title: "Reprint {token} allowed", type: B, default: "front_desk_on_else_off", levels: ["counter"], permission: "counters.manage" },
  { key: "checkout.idle_hours", ref: "#49", title: "Auto {checkout} hours after last activity", type: int(1, 12, "hours"), default: 2, levels: ["location"], permission: "checkout_rules.manage" },
  { key: "checkout.fixed_clock_time", ref: "#50", title: "Auto {checkout} at a fixed clock time instead", type: B, default: false, levels: [], fixed: true, permission: "checkout_rules.manage" },
  { key: "checkout.end_of_day_time", ref: "#51", title: "End-of-day {checkout} time", type: { kind: "text", maxLength: 5 }, default: "23:59", levels: [], fixed: true, permission: "checkout_rules.manage" },
  { key: "provider.target_minutes", ref: "#52", title: "Target {service_time} per {provider}", type: int(1, 240, "minutes"), default: 10, levels: ["provider"], storedOn: "providers.target_minutes", permission: "providers.manage" },
  { key: "tags.list", ref: "#53", title: "Internal {tag} list", type: { kind: "json" }, default: [], levels: ["organisation"], storedOn: "tags", permission: "tags.manage" },
  { key: "messages.token_template", ref: "#54", title: "Template for sending the {token} number", type: tpl, default: "provided", levels: ["organisation", "location"], permission: "templates.manage" },
  { key: "messages.places_away_enabled", ref: "#55", title: "Automatic \"you are X away\" message", type: B, default: false, levels: ["location"], needsConnection: true, permission: "messaging.manage" },
  { key: "messages.places_away_count", ref: "#56", title: "How many places away it fires", type: int(1, 20, "places"), default: 3, levels: ["location"], permission: "messaging.manage" },
  { key: "messages.channels", ref: "#57", title: "Message channels", type: { kind: "json" }, default: ["wa_me"], levels: ["organisation"], needsConnection: true, permission: "messaging.manage" },
  { key: "calls.provider_out_of_order", ref: "#58", title: "{Provider} can call out of order", type: B, default: false, levels: ["user"], permission: "users.manage" },
  { key: "print.token_template", ref: "#59", title: "{Token} print template", type: { kind: "json" }, default: "all_fields_on", levels: ["location"], permission: "templates.manage" },
  { key: "print.token_shows_wait", ref: "#60", title: "Approximate wait printed on the {token}", type: B, default: true, levels: ["location"], permission: "templates.manage" },
  { key: "print.slip_template", ref: "#61", title: "{Pickup_slip} print template", type: { kind: "json" }, default: "all_fields_on", levels: ["pipeline"], permission: "templates.manage" },
  { key: "print.slip_shows_stage_durations", ref: "#62", title: "Stage duration on the {pickup_slip}", type: B, default: true, levels: ["pipeline"], permission: "templates.manage" },
  { key: "print.slip_instructions", ref: "#63", title: "Instructions text on the {pickup_slip}", type: { kind: "text", maxLength: 300 }, default: "", levels: ["pipeline"], permission: "templates.manage" },
  { key: "booking_links.active", ref: "#64", title: "{Booking} links on or off", type: B, default: false, levels: ["booking_link"], storedOn: "booking_links.active", permission: "booking_links.manage" },
  { key: "booking_links.require_code", ref: "#65", title: "One-time code on {booking} links", type: B, default: false, levels: ["organisation"], needsConnection: true, permission: "booking_links.manage" },
  { key: "print.qr_enabled", ref: "#66", title: "QR code on all prints", type: B, default: false, levels: ["location"], permission: "templates.manage" },
  { key: "print.qr_destination", ref: "#67", title: "QR destination link", type: { kind: "text", maxLength: 500 }, default: "", levels: ["location"], permission: "templates.manage" },

  // ---- 05 §2: settings from decisions and standards ----
  { key: "tokens.start_number", ref: "§2:token_start", title: "{Token} starting number", type: int(1, 9999), default: 1, levels: ["location"], storedOn: "locations.token_start", permission: "locations.manage" },
  { key: "tokens.min_digits", ref: "owner:D-0384", title: "{Token} number shows at least this many digits", type: int(1, 3), default: 3, levels: ["organisation"], permission: "queue_rules.manage" },
  { key: "provider.display_prefix", ref: "§2:display_prefix", title: "{Provider} display prefix (letter)", type: { kind: "text", maxLength: 1 }, default: null, levels: ["provider"], storedOn: "providers.display_prefix", permission: "providers.manage" },
  { key: "shifts.caps", ref: "§2:shift_caps", title: "{Shift} caps: pre-book, {walk_in}, online, each hard or soft", type: { kind: "json" }, default: null, levels: ["shift"], storedOn: "shifts.online_cap", permission: "shifts.manage" },
  { key: "touchpoint.who_may_book", ref: "§2:who_may_book", title: "Who may book: per {counter_type.touchpoint} {counter}", type: B, default: "per_#32", levels: [], fixed: true, permission: "counters.manage" },
  { key: "labels.overrides", ref: "§2:label_overrides", title: "Label overrides", type: { kind: "json" }, default: null, levels: ["organisation", "location"], permission: "terminology.manage" },
  { key: "languages.visitor", ref: "§2:visitor_languages", title: "{Person} languages on", type: { kind: "json" }, default: ["en"], levels: ["organisation"], permission: "general_rules.manage" },
  { key: "display.masked_names", ref: "§2:masked_names", title: "Masked names on TV", type: B, default: false, levels: ["display"], storedOn: "displays.privacy", permission: "displays.manage" },
  { key: "display.voice_repeat", ref: "§2:voice_repeat", title: "Voice repeat count", type: int(1, 3, "times"), default: 1, levels: ["display"], storedOn: "displays.voice_repeat", permission: "displays.manage" },
  { key: "display.voice_languages", ref: "§2:voice_languages", title: "Voice languages per TV", type: { kind: "json" }, default: "all_visitor_languages_on", levels: ["display"], storedOn: "displays.voice_languages", permission: "displays.manage" },
  { key: "counters.auto_print", ref: "§2:auto_print", title: "Auto print {token}", type: B, default: true, levels: ["counter"], permission: "counters.manage" },
  { key: "location.day_start_hour", ref: "§2:day_start", title: "Day-start hour", type: int(0, 12, "hour"), default: 4, levels: ["location"], storedOn: "locations.day_start_hour", permission: "locations.manage" },
  { key: "location.time_zone", ref: "§2:time_zone", title: "Time zone", type: { kind: "text", maxLength: 64 }, default: "Asia/Kolkata", levels: ["organisation", "location"], storedOn: "locations.time_zone", permission: "settings.location_regional.manage" },
  { key: "clock.show", ref: "§2:clock", title: "Show the clock", type: B, default: true, levels: ["organisation", "location"], permission: "general_rules.manage" },
  { key: "clock.time_format", ref: "§2:clock", title: "12 or 24 hour", type: en("12h", "24h"), default: "12h", levels: ["organisation", "location"], storedOn: "locations.time_format", permission: "general_rules.manage" },
  { key: "clock.seconds", ref: "§2:clock", title: "Show seconds", type: B, default: true, levels: ["organisation", "location"], permission: "general_rules.manage" },
  // ux-spec §0.2 changes this default from "no date" to shown (D-0004).
  { key: "clock.date", ref: "§2:clock", title: "Show the date", type: B, default: true, levels: ["organisation", "location"], permission: "general_rules.manage" },
  { key: "clock.date_format", ref: "§2:clock", title: "Date format", type: en("ddd, DD MMM YYYY", "DD/MM/YY", "MM/DD/YY", "DD-MM-YYYY", "YYYY-MM-DD", "DD/MM/YYYY"), default: "ddd, DD MMM YYYY", levels: ["organisation", "location"], storedOn: "locations.date_format", permission: "general_rules.manage" },
  { key: "organisation.location_word", ref: "§2:location_word", title: "{Location} display word and ID format", type: { kind: "json" }, default: { word: "Location", format: "numeric", width: 2 }, levels: ["organisation"], storedOn: "entities.location_word", permission: "organisation.manage" },
  { key: "organisation.theme", ref: "§2:theme", title: "Theme colour and logo", type: { kind: "json" }, default: null, levels: ["organisation"], storedOn: "entities.theme_colour", permission: "organisation.manage" },
  { key: "privacy.retention_years", ref: "§2:retention", title: "Retention period for identity", type: { kind: "enum", options: ["1", "2", "3"] }, default: "3", levels: ["organisation"], permission: "retention.manage" },
  { key: "notifications.channels", ref: "§2:notification_channels", title: "Notification channels (in-app always on)", type: { kind: "json" }, default: { email: false, push: false, sms: false, whatsapp: false }, levels: ["organisation"], hidden: true, permission: "general_rules.manage" },
  // ux-spec §2.6: one per-user theme preference, recorded in 05 §2 by the UX spec.
  { key: "user.theme", ref: "§2:user_theme", title: "Appearance", type: en("light", "dark"), default: "device", levels: ["user"], permission: "users.manage" },

  // ---- Owner-approved additions (decision log) ----
  { key: "user.landing_page", ref: "owner:D-0011", title: "Default landing page", type: { kind: "text", maxLength: 200 }, default: "by_role", levels: ["user"], permission: "users.landing_page" },
  { key: "regional.country", ref: "owner:D-0014", title: "Country", type: { kind: "text", maxLength: 2 }, default: "IN", levels: ["organisation", "location"], storedOn: "entities.default_country", permission: "general_rules.manage" },
  { key: "regional.country_code", ref: "owner:D-0014", title: "Country code", type: { kind: "text", maxLength: 5 }, default: "+91", levels: ["organisation", "location"], permission: "general_rules.manage" },
  { key: "location.logo", ref: "owner:D-0102", title: "Logo for this location's TVs", type: { kind: "json" }, default: null, levels: ["location"], storedOn: "locations.logo_path", permission: "locations.manage" },
  { key: "display.announcement", ref: "owner:D-0102", title: "TV announcement line", type: { kind: "text", maxLength: 140 }, default: null, levels: ["display"], storedOn: "displays.announcement", permission: "displays.manage" },
  { key: "checkout.day_end_enabled", ref: "owner:D-0141", title: "Auto {checkout} every {person} and close open {token_plural} at 11:59 PM", type: B, default: true, levels: ["location"], permission: "checkout_rules.manage" },
  // v6.1 §5.5 organisation auto sign-out (D-0202). Whichever comes first applies.
  { key: "security.auto_sign_out_idle_hours", ref: "owner:D-0202", title: "Sign out after this many hours without activity", type: int(1, 720, "hours"), default: 8, levels: ["organisation"], permission: "general_rules.manage" },
  { key: "security.auto_sign_out_at", ref: "owner:D-0202", title: "Also sign everyone out every day at", type: en("off", "00:00", "01:00", "02:00", "03:00", "04:00", "05:00", "06:00", "07:00", "08:00", "09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00", "19:00", "20:00", "21:00", "22:00", "23:00"), default: "off", levels: ["organisation"], permission: "general_rules.manage" },
];

export const SETTINGS_BY_KEY: ReadonlyMap<string, SettingDef> = new Map(SETTINGS.map((s) => [s.key, s]));
