/**
 * Tool output follows the export rule (QuDesk non-negotiable 12, v8.1 §22.3 and §12.6, D-0422): no visitor's name, no
 * mobile number and no text that somebody typed about a visitor ever reaches an AI app.
 *
 * It works the safe way round. A field whose name says that it holds a name, a contact or free text is dropped unless it
 * is listed here as one that never holds a visitor's, so a field that is added to a screen later stays out by itself. A
 * number that looks like a phone number is taken out of whatever text it stands in. Dates, times and ids stay.
 */
const MAY_HOLD_A_PERSON = /name|phone|mobile|email|contact|person|visitor|note|comment|reason|remark|message|template|text|address|label|title|info/i;

/** Names of things and of staff, which the {user} sees on screen, and one yes-or-no. */
const NOT_A_VISITOR = new Set([
  "name", "provider_name", "counter_name", "hall_name", "location_name", "organisation_name", "role_name", "user_name", "no_mobile",
]);

const DATE_OR_TIME = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)?)?$/;
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Eight digits or more, in any script and however they are spaced: any dash, dots, slashes and signs nobody sees too. */
const PHONE = /\+?\(?\p{Nd}(?:[\s().\p{Pd}\p{Cf}\u2212\u00b7_/]*\p{Nd}){7,}/gu;
const WRITTEN_DATE = /^\d{1,2}([/.-])\d{1,2}\1(19|20)\d{2}$/;
/** QuDesk makes these itself, from a prefix, the day and a running number; the other tools need them whole. */
const REFERENCES = new Set(["reference", "booking_reference"]);
const REFERENCE = /^[A-Z0-9-]{1,30}$/i;

const withoutNumbers = (s: string) => (DATE_OR_TIME.test(s) || ID.test(s) ? s : s.replace(PHONE, (n) => (WRITTEN_DATE.test(n) ? n : "[removed]")));

export function scrubForAi(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(scrubForAi);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v)
      // bracket_start: the half hour the database keeps for its forecasts; nobody was told it (D-0380).
      .filter(([k]) => k !== "bracket_start" && (NOT_A_VISITOR.has(k) || !MAY_HOLD_A_PERSON.test(k)))
      .map(([k, x]) => [withoutNumbers(k), REFERENCES.has(k) && typeof x === "string" && REFERENCE.test(x) ? x : scrubForAi(x)]));
  }
  if (typeof v === "string") return withoutNumbers(v);
  if (typeof v === "number" && Number.isInteger(v) && Math.abs(v) >= 1e9) return "[removed]";
  return v;
}
