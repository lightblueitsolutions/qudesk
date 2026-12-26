/**
 * Tool output follows the export rule (QuDesk non-negotiable 12, LBIT v6.1 §22.3 and §12.6):
 * no visitor name and no mobile number ever reaches an AI app. Keys that carry them are
 * dropped, and any value that looks like a phone number is removed as a safety net.
 * Staff names (a {provider}, who booked) stay: the user sees them on screen and they are
 * not visitor personal data.
 */
const PERSONAL_KEYS = new Set([
  "person_name", "person", "contact_name", "visitor_name", "full_name_person", "phone", "phone_e164", "mobile", "masked_phone",
  "email", "contact", "contacts", "contact_id", "person_id", "names",
]);
const PHONE = /^\+?[0-9][0-9 ()-]{7,18}$/;

export function scrubForAi(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(scrubForAi);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (k === "bracket_start") continue; // the half hour the database keeps for its forecasts; nobody was told it (D-0380)
      if (PERSONAL_KEYS.has(k) || /phone|mobile/i.test(k)) continue;
      out[k] = scrubForAi(x);
    }
    return out;
  }
  if (typeof v === "string" && PHONE.test(v.trim())) return "[removed]";
  return v;
}
