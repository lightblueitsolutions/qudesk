/** Time zones offered in forms (all IANA zones the runtime knows) and the allowed date formats. */
import type { DateFormat } from "./clock";

export const TIME_ZONES: readonly string[] = (() => {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "America/New_York", "UTC"];
  }
})();

export const DATE_FORMATS: readonly DateFormat[] = ["ddd, DD MMM YYYY", "DD/MM/YYYY", "DD/MM/YY", "MM/DD/YY", "DD-MM-YYYY", "YYYY-MM-DD"];
