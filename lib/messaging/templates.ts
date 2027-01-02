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

export type MessageKind = "booking_confirmation" | "token_issued" | "places_away" | "ready_for_pickup" | "link_code" | "tv_offline" | "staff_code";
/** What has a text for SMS and WhatsApp. */
export const MESSAGE_KINDS: readonly MessageKind[] = ["booking_confirmation", "token_issued", "places_away", "ready_for_pickup", "link_code", "tv_offline", "staff_code"];
/** What has a channel of its own. An offline display is a notice to the team: it goes by the ways chosen for those (D-0446). */
export const CHANNEL_KINDS: readonly MessageKind[] = MESSAGE_KINDS.filter((k) => k !== "tv_offline");
export type MessageLanguage = "en" | "ml";
/** What goes to the team goes in English, the language of QuDesk; the rest in the visitors' language. */
export const messageLanguages = (k: MessageKind): readonly MessageLanguage[] => (k === "staff_code" || k === "tv_offline" ? ["en"] : ["en", "ml"]);

/**
 * Provided texts for the automatic messages, per kind and visitor language, used until
 * the organisation saves its own (Settings, Messaging). English booking and token texts
 * are settings #5 and #54. The Malayalam texts await a native speaker's review (owner list).
 */
export const PROVIDED_MESSAGES: Record<MessageKind, { en: string; ml?: string }> = {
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
  staff_code: {
    en: "{{code}} is your sign-in code for {{organisation}}. It expires in 10 minutes. Never share it.",
  },
  tv_offline: {
    en: "{{organisation}}, {{location}}: {counter_type.display} {{display}} has been offline for 5 minutes.",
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

/**
 * The {{fields}} each message can use (v6.1 §11.4): exactly the values the database puts on
 * that message's outbox row, which are the fields of its provided texts. A saved text with
 * any other field is refused, so a message never goes out with a blank where a value was meant.
 */
export const ALLOWED_FIELDS: Record<MessageKind, readonly string[]> = Object.fromEntries(
  MESSAGE_KINDS.map((k) => [k, [...new Set([...templateFields(PROVIDED_MESSAGES[k].en), ...templateFields(PROVIDED_MESSAGES[k].ml ?? "")])]]),
) as unknown as Record<MessageKind, readonly string[]>;

/** The {{fields}} in a text that its message does not have. */
export function unknownFields(kind: MessageKind, body: string): string[] {
  const allowed = ALLOWED_FIELDS[kind];
  return templateFields(body).filter((f) => !allowed.includes(f));
}

/** Made-up values for the preview beside the editor (§11.4). Never real data. */
export const SAMPLE_VALUES: Record<string, string> = {
  organisation: "Sample Service Centre", location: "Main Road", token: "A-012", reference: "BK-4821",
  date: "Mon 14 Dec", bracket: "9:00 AM - 1:00 PM", provider: "Arjun", position: "3", counter: "Desk 1", code: "482913", display: "Hall TV",
};

/** Characters that fit the plain SMS alphabet (GSM 03.38); the extension set counts twice. */
const GSM = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXT = "^{}\\[~]|€\f";

/**
 * Length of a text as SMS (§11.4): plain alphabet 160 characters in one message, 153 per part
 * when longer; anything else (Malayalam, emoji) 70, then 67 per part.
 */
export function smsLength(text: string): { chars: number; segments: number; unicode: boolean } {
  let units = 0;
  let unicode = false;
  for (const ch of text) {
    if (GSM.includes(ch)) units += 1;
    else if (GSM_EXT.includes(ch)) units += 2;
    else { unicode = true; break; }
  }
  if (unicode) {
    const chars = [...text].length;
    return { chars, unicode, segments: chars === 0 ? 0 : chars <= 70 ? 1 : Math.ceil(chars / 67) };
  }
  return { chars: units, unicode, segments: units === 0 ? 0 : units <= 160 ? 1 : Math.ceil(units / 153) };
}

/** When each message joined the catalogue; a message is marked New for 30 days after (§11.3). */
export const MESSAGE_KIND_ADDED: Record<MessageKind, string> = {
  booking_confirmation: "2026-12-05", token_issued: "2026-12-05", places_away: "2026-12-05",
  ready_for_pickup: "2026-12-05", link_code: "2026-12-05", tv_offline: "2026-12-05",
  staff_code: "2026-12-27",
};

export function isNewKind(kind: MessageKind, now: Date): boolean {
  const added = Date.parse(`${MESSAGE_KIND_ADDED[kind]}T00:00:00Z`);
  return now.getTime() - added < 30 * 86_400_000;
}

/** The languages a WhatsApp template is approved in here. "en" and "en_US" are two different ones to Meta (D-0442). */
export const APPROVED_LANGUAGES = ["en", "en_US", "en_GB", "en_IN", "ml"] as const;
export const ENGLISH_LANGUAGES: { id: (typeof APPROVED_LANGUAGES)[number]; label: string }[] = [
  { id: "en", label: "English" }, { id: "en_US", label: "English (US)" }, { id: "en_GB", label: "English (UK)" }, { id: "en_IN", label: "English (IND)" },
];
