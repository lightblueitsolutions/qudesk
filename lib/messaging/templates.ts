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

export type MessageKind = "booking_confirmation" | "token_issued" | "places_away" | "ready_for_pickup" | "link_code" | "tv_offline";
export const MESSAGE_KINDS: readonly MessageKind[] = ["booking_confirmation", "token_issued", "places_away", "ready_for_pickup", "link_code", "tv_offline"];
export type MessageLanguage = "en" | "ml";

/**
 * Provided texts for the automatic messages, per kind and visitor language, used until
 * the organisation saves its own (Settings, Messaging). English booking and token texts
 * are settings #5 and #54. The Malayalam texts await a native speaker's review (owner list).
 */
export const PROVIDED_MESSAGES: Record<MessageKind, Record<MessageLanguage, string>> = {
  booking_confirmation: {
    en: PROVIDED_TEMPLATES["messages.booking_reference_template"],
    ml: "{{organisation}}, {{location}}: {{date}}, {{bracket}}, {{provider}}. നമ്പർ {{reference}}. വരുമ്പോൾ ഇത് കാണിക്കുക.",
  },
  token_issued: {
    en: PROVIDED_TEMPLATES["messages.token_template"],
    ml: "{{organisation}}, {{location}}: നിങ്ങളുടെ നമ്പർ {{token}}.",
  },
  places_away: {
    en: "{{organisation}}, {{location}}: {token} {{token}}, you are {{position}} places away. Please stay close.",
    ml: "{{organisation}}, {{location}}: നമ്പർ {{token}}, നിങ്ങൾക്ക് മുമ്പിൽ ഇനി {{position}} പേർ. ദയവായി അടുത്തുണ്ടാകുക.",
  },
  ready_for_pickup: {
    en: "{{organisation}}, {{location}}: {token} {{token}} is ready. Please collect it at {{counter}}.",
    ml: "{{organisation}}, {{location}}: നമ്പർ {{token}} തയ്യാറാണ്. {{counter}}-ൽ നിന്ന് വാങ്ങുക.",
  },
  link_code: {
    en: "{{code}} is your code for {{organisation}}. It expires in 10 minutes.",
    ml: "{{organisation}}: നിങ്ങളുടെ കോഡ് {{code}}. 10 മിനിറ്റിനുള്ളിൽ ഉപയോഗിക്കുക.",
  },
  tv_offline: {
    en: "{{organisation}}, {{location}}: {counter_type.display} {{display}} has been offline for 5 minutes.",
    ml: "{{organisation}}, {{location}}: {{display}} 5 മിനിറ്റായി ഓഫ്‌ലൈനാണ്.",
  },
};

/** The {{field}} names in a template, in order of first appearance (the provider variables). */
export function templateFields(template: string): string[] {
  const out: string[] = [];
  for (const m of template.matchAll(/\{\{(\w+)\}\}/g)) if (!out.includes(m[1]!)) out.push(m[1]!);
  return out;
}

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
