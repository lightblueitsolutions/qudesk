/**
 * Builds one outgoing message from an outbox row (pure, unit-tested). The database gives
 * the kind, the visitor language, the tenant's template (or none), the tenant's words and
 * the raw values; this fills the text and lists the provider variables in order.
 */
import { resolveLabels, type LabelOverrides } from "@/lib/labels/format";
import { formatBusinessDate, formatDayOf, formatTimeOf, messageSpan, WRITTEN } from "@/lib/time/clock";
import type { OutgoingMessage } from "./adapter";
import { fillTemplate, PROVIDED_MESSAGES, templateFields, type MessageKind, type MessageLanguage } from "./templates";

export interface OutboxRow {
  id: string;
  /** Which try this is, from 1. */
  attempt: number;
  entity_id: string;
  kind: MessageKind;
  channel: "sms" | "whatsapp";
  language: MessageLanguage;
  to: string;
  values: Record<string, string | number | null | undefined>;
  body: string | null;
  provider_template_id: string | null;
  /** The language the template was approved in at WhatsApp, such as en_US. */
  provider_language?: string | null;
  labels: { organisation: LabelOverrides | null; location: LabelOverrides | null };
}

export function composeMessage(row: OutboxRow): OutgoingMessage {
  const labels = resolveLabels(row.labels.organisation, row.labels.location);
  const tz = String(row.values.time_zone ?? "Asia/Kolkata");
  const raw = row.values;
  const values: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) if (v !== null && v !== undefined) values[k] = String(v);
  if (raw.date) values.date = formatBusinessDate(String(raw.date), WRITTEN);
  // A time after midnight is on the day after its business day.
  if (raw.date && raw.bracket) values.date = formatDayOf(String(raw.bracket), tz, WRITTEN);
  // The hours of the shift (D-0380). A row from before the change has a start only.
  if (raw.bracket) values.bracket = raw.bracket_end ? messageSpan({ starts_at: String(raw.bracket), ends_at: String(raw.bracket_end) }, tz, "12h") : formatTimeOf(String(raw.bracket), tz, "12h");
  const language: MessageLanguage = row.language === "ml" ? "ml" : "en";
  const template = row.body && row.body.trim() ? row.body : PROVIDED_MESSAGES[row.kind][language] ?? PROVIDED_MESSAGES[row.kind].en;
  return {
    to: row.to,
    text: fillTemplate(template, labels, values),
    templateId: row.provider_template_id,
    templateLanguage: row.provider_language ?? null,
    variables: templateFields(template).map((f) => values[f] ?? ""),
    language,
    ...(values.code ? { code: values.code } : {}),
  };
}
