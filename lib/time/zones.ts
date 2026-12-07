/** Time zones offered in forms (all IANA zones the runtime knows) and the allowed date formats. */
import type { DateFormat } from "./clock";

/**
 * Current IANA names that some runtimes list only under an old alias. Chrome's
 * Intl.supportedValuesOf("timeZone") gives "Asia/Calcutta" and no "Asia/Kolkata", so a form
 * rendered in Chrome showed the first zone in the list for an Indian organisation and a save
 * would have stored it (fixed in D-0130). These are always offered.
 */
const CURRENT_NAMES = ["Asia/Kolkata", "Asia/Kathmandu", "Asia/Yangon", "Asia/Ho_Chi_Minh", "Europe/Kyiv", "America/Nuuk", "Pacific/Kanton", "Atlantic/Faroe", "UTC"];
/** Old aliases left out once their current name is offered. */
const OLD_NAMES = new Set(["Asia/Calcutta", "Asia/Katmandu", "Asia/Rangoon", "Asia/Saigon", "Europe/Kiev", "America/Godthab", "Pacific/Enderbury", "Atlantic/Faeroe"]);

export const TIME_ZONES: readonly string[] = (() => {
  let all: string[];
  try {
    all = [...Intl.supportedValuesOf("timeZone")];
  } catch {
    all = ["Asia/Dubai", "Asia/Singapore", "Europe/London", "America/New_York"];
  }
  return [...new Set([...all.filter((z) => !OLD_NAMES.has(z)), ...CURRENT_NAMES])].sort();
})();

/** The zones for a select, with the stored value included even if this runtime does not list it. */
export function zoneOptions(current?: string | null): readonly string[] {
  return current && !TIME_ZONES.includes(current) ? [current, ...TIME_ZONES] : TIME_ZONES;
}

export const DATE_FORMATS: readonly DateFormat[] = ["ddd, DD MMM YYYY", "DD/MM/YYYY", "DD/MM/YY", "MM/DD/YY", "DD-MM-YYYY", "YYYY-MM-DD"];
