import type { T } from "@/lib/labels/format";
import { COUNTER_TYPE_KEYS } from "./controls";

/**
 * Plain names for the option keys of settings rows (D-0141), so no row shows a stored key.
 * Tenant nouns go through the label helper.
 */
export function settingOptionLabels(key: string, t: T): Record<string, string> {
  switch (key) {
    case "counters.create_types":
      return Object.fromEntries(COUNTER_TYPE_KEYS.map((k) => [k, t(`{Counter_type.${k}_plural}`)]));
    case "languages.visitor":
      return { en: "English", ml: "Malayalam (മലയാളം)" };
    case "notifications.channels":
      return { email: "Email", push: "Push on this device", sms: "SMS", whatsapp: "WhatsApp" };
    case "booking.reference_format":
      return { MMDD: "Month-day", DDMM: "Day-month", YYMMDD: "Year-month-day", none: "None" };
    case "privacy.retention_years":
      return { "1": "1 year", "2": "2 years", "3": "3 years" };
    default:
      return {};
  }
}
