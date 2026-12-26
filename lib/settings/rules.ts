import { SETTINGS, type SettingDef } from "./registry";

/** Settings edited on the {location} Printing tab instead of as generic rule rows. */
export const PRINTING_KEYS = new Set(["print.token_template", "print.token_shows_wait", "print.qr_enabled", "print.qr_destination"]);

/**
 * The registry rows shown on Settings, Day rules (D-0130): every tenant-editable setting at
 * the organisation or location level that has no screen of its own. Values stored on a record
 * (D-0027), messages and the booking-link code (Messaging), and printing (the {location} page)
 * are edited elsewhere; label overrides live on Settings, Words.
 */
export function ruleSettings(): SettingDef[] {
  return SETTINGS.filter((s) => !s.fixed && !s.hidden && !s.storedOn && !s.key.startsWith("messages.") && s.key !== "booking_links.require_code" && !PRINTING_KEYS.has(s.key) && s.key !== "labels.overrides"
    && (s.levels.includes("organisation") || s.levels.includes("location")));
}
