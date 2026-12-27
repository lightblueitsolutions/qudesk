import "server-only";

import { unread } from "@/lib/supabase/all-rows";
import { supabaseServer } from "@/lib/supabase/server";

export interface ConnectionRow {
  id: string; channel: "sms" | "whatsapp"; provider: string; key_hint: string; sender_id: string | null;
  status: "pending" | "active" | "failed"; checklist: Record<string, boolean>; verified_at: string | null; last_test_at: string | null; last_error: string | null;
  /** When a reply last came in (D-0443). */
  inbound_at: string | null;
}
export interface TemplateRow {
  kind: string; language: "en" | "ml"; body: string | null; provider_template_id: string | null;
  /** WhatsApp: the language the template was approved in (D-0442). */
  provider_language: string | null;
  /** v6.1 §11.4 (D-0209): provider approval of the current text; the last approved text is what is sent. */
  approval_status: "pending" | "approved" | "rejected"; approved_provider_template_id: string | null; approved_at: string | null;
}
export interface OutboxLogRow { id: string; kind: string; channel: string; status: string; attempts: number; created_at: string; sent_at: string | null; error: string | null; location_name: string | null }

export async function listConnections(): Promise<ConnectionRow[]> {
  const db = await supabaseServer();
  const { data } = await db.from("messaging_connections")
    .select("id, channel, provider, key_hint, sender_id, status, checklist, verified_at, last_test_at, last_error, inbound_at").order("channel");
  return (data ?? []) as ConnectionRow[];
}

/** Organisation-wide templates (location overrides are set per location). */
export async function listMessageTemplates(): Promise<TemplateRow[]> {
  const db = await supabaseServer();
  const { data } = await db.from("message_templates").select("kind, language, body, provider_template_id, provider_language, approval_status, approved_provider_template_id, approved_at").is("location_id", null);
  return (data ?? []) as TemplateRow[];
}

export async function outboxLog(limit = 100): Promise<OutboxLogRow[]> {
  const db = await supabaseServer();
  const { data, error, status } = await db.rpc("outbox_log", { p_limit: limit });
  if (error) throw unread(error, status);
  return (data ?? []) as OutboxLogRow[];
}
