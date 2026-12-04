/**
 * Provided message texts (05 #5, #54). A tenant can replace them per organisation or
 * location; until then these apply. Words go through the label placeholders, values
 * through {{name}} fields filled at send time.
 */
import { formatText, type Labels } from "@/lib/labels/format";

export const PROVIDED_TEMPLATES = {
  "messages.booking_reference_template":
    "{Booking_ref} {{reference}} at {{organisation}}, {{location}}: {{date}}, {{bracket}}, with {{provider}}. Show this when you arrive.",
  "messages.token_template": "Your {token} at {{organisation}}, {{location}}: {{token}}.",
} as const;

/** Fills a template: label placeholders first, then {{field}} values. */
export function fillTemplate(template: string, labels: Labels, values: Record<string, string>): string {
  const withWords = formatText(template.replace(/\{\{(\w+)\}\}/g, "\u0000$1\u0000"), labels);
  return withWords.replace(/\u0000(\w+)\u0000/g, (_, k: string) => values[k] ?? "");
}

/** A wa.me link (06 §8): digits only, the text URL-encoded. Needs no connection. */
export function waMeLink(phoneE164: string | null, text: string): string {
  const digits = (phoneE164 ?? "").replace(/\D/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
