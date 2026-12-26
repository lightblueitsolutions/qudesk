"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/lib/admin/actions";
import { getShellContext } from "@/lib/context/shell";
import { adapterFor, PROVIDER_FIELDS, testProviderAllowed, type ProviderKey } from "@/lib/messaging/adapter";
import { hasMessagingKey, keyHint, sealKeys } from "@/lib/messaging/crypto";
import { APPROVED_LANGUAGES, CHANNEL_KINDS, MESSAGE_KINDS, unknownFields, type MessageKind } from "@/lib/messaging/templates";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";
import { serverRpcSecret, supabaseAnon } from "@/lib/supabase/server";

/**
 * Settings, Messaging (03 §14, 08 phase 8). Keys are encrypted here, before they reach
 * the database, and are never sent back to the browser. A connection turns active only
 * after a test message the provider accepts.
 */

const PATH = "/settings/messaging";
const done = (): ActionState => {
  revalidatePath(PATH);
  return { ok: true, at: Date.now() };
};
const uuid = z.uuid();
const cidOf = (f: FormData) => {
  const v = uuid.safeParse(f.get("cid"));
  return v.success ? v.data : randomUUID();
};
const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v.trim() : "";
};
const channel = z.enum(["sms", "whatsapp"]);
const phone = z.string().regex(/^\+[1-9][0-9]{6,14}$/);

export async function saveConnectionAction(_: ActionState, f: FormData): Promise<ActionState> {
  const ch = channel.safeParse(str(f, "channel"));
  if (!ch.success) return failWith("invalid_value");
  const provider = (str(f, "provider") || (ch.data === "sms" ? "msg91" : "whatsapp_cloud")) as ProviderKey;
  const allowed = ch.data === "sms" ? ["msg91"] : ["whatsapp_cloud"];
  if (testProviderAllowed()) allowed.push("test");
  if (!allowed.includes(provider)) return failWith("invalid_value", "provider");
  if (!hasMessagingKey()) return failWith("messaging_key_missing");

  const keys: Record<string, string> = {};
  for (const field of PROVIDER_FIELDS[provider]) {
    const v = str(f, field.key);
    if (!v && field.optional) continue;
    if (!v || v.length > 1000) return failWith("invalid_value", field.key);
    keys[field.key] = v;
  }
  const sender = str(f, "sender_id").slice(0, 40) || null;
  const to = phone.safeParse(`${str(f, "test_to_cc")}${str(f, "test_to").replace(/\D/g, "").replace(/^0+/, "")}`);
  if (!to.success) return failWith("invalid_phone", "test_to");
  const testLanguage = z.enum(APPROVED_LANGUAGES).safeParse(str(f, "test_language"));
  const templateId = str(f, "test_template").slice(0, 120) || (provider === "whatsapp_cloud" ? "hello_world" : "");
  if (provider === "msg91" && !templateId) return failWith("template_id_missing", "test_template");

  const secretField = PROVIDER_FIELDS[provider].find((x) => x.secret)!.key;
  const saved = await rpc("save_messaging_connection", {
    p_client_event_id: cidOf(f), p_channel: ch.data, p_provider: provider,
    p_encrypted_keys: sealKeys(keys), p_key_hint: keyHint(keys[secretField]!), p_sender_id: sender,
  });
  if (!saved.ok) return failWith(saved.code);

  // The test send uses the keys just typed; the result decides active or failed.
  const ctx = await getShellContext();
  const adapter = adapterFor(provider, keys, sender);
  const r = adapter
    ? await adapter.send({ to: to.data, text: "QuDesk test message", templateId, variables: [], language: "en",
      // Meta provides its own test template, hello_world, in American English only.
      templateLanguage: templateId === "hello_world" ? "en_US" : testLanguage.success ? testLanguage.data : null })
    : { ok: false as const, error: "no_adapter", retry: false };
  await supabaseAnon().rpc("messaging_test_result", {
    p_secret: serverRpcSecret(), p_entity: ctx.organisation.id, p_channel: ch.data, p_ok: r.ok, p_error: r.ok ? null : r.error,
  });
  if (!r.ok) {
    revalidatePath(PATH);
    return failWith("test_failed");
  }
  return done();
}

export async function deleteConnectionAction(_: ActionState, f: FormData): Promise<ActionState> {
  const ch = channel.safeParse(str(f, "channel"));
  if (!ch.success) return failWith("invalid_value");
  const r = await rpc("delete_messaging_connection", { p_client_event_id: cidOf(f), p_channel: ch.data });
  return r.ok ? done() : failWith(r.code);
}

export async function saveChecklistAction(_: ActionState, f: FormData): Promise<ActionState> {
  const ch = channel.safeParse(str(f, "channel"));
  if (!ch.success) return failWith("invalid_value");
  const items: Record<string, boolean> = {};
  for (const k of f.getAll("item")) if (typeof k === "string" && /^[a-z_]{2,40}$/.test(k)) items[k] = true;
  const r = await rpc("save_messaging_checklist", { p_client_event_id: cidOf(f), p_channel: ch.data, p_checklist: items });
  return r.ok ? done() : failWith(r.code);
}

/** #57: the channel per message kind; all off means wa.me only. */
export async function saveChannelsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const value: Record<string, string> = {};
  for (const kind of CHANNEL_KINDS) {
    const v = str(f, kind) || "off";
    if (!["off", "sms", "whatsapp"].includes(v)) return failWith("invalid_setting");
    if (v !== "off") value[kind] = v;
  }
  const r = await rpc("set_setting", {
    p_client_event_id: cidOf(f), p_level: "organisation", p_scope_id: null, p_key: "messages.channels",
    p_value: Object.keys(value).length ? value : ["wa_me"],
  });
  return r.ok ? done() : failWith(r.code);
}

/** By which ways a notice also reaches the team; the app itself always shows it (D-0446). */
export async function saveNoticeChannelsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const on = f.getAll("way");
  const r = await rpc("set_setting", {
    p_client_event_id: cidOf(f), p_level: "organisation", p_scope_id: null, p_key: "notifications.channels",
    p_value: Object.fromEntries(["email", "sms", "whatsapp"].map((k) => [k, on.includes(k)])),
  });
  return r.ok ? done() : failWith(r.code);
}

/**
 * One template: the text and the provider's template id. English confirmation and token
 * texts are settings #5 and #54, which also fill the wa.me links; the rest are rows.
 */
export async function saveTemplateAction(_: ActionState, f: FormData): Promise<ActionState> {
  const kind = z.enum(MESSAGE_KINDS as [string, ...string[]]).safeParse(str(f, "kind"));
  const language = z.enum(["en", "ml"]).safeParse(str(f, "language"));
  if (!kind.success || !language.success) return failWith("invalid_value");
  // "Reset to provided text" saves an empty text, which means the provided one (§11.4).
  const body = f.get("reset") === "1" ? "" : str(f, "body");
  if (body.length > 1000) return failWith("invalid_value", "body");
  // v6.1 §11.4: only the message's own fields (the database checks again, D-0204).
  if (unknownFields(kind.data as MessageKind, body).length) return failWith("template_unknown_field", "body");
  const templateId = str(f, "provider_template_id").slice(0, 120);
  // Not on the form: the stored one stays (D-0442).
  const approvedIn = z.enum(APPROVED_LANGUAGES).safeParse(str(f, "provider_language"));
  const settingKey = language.data === "en"
    ? kind.data === "booking_confirmation" ? "messages.booking_reference_template" : kind.data === "token_issued" ? "messages.token_template" : null
    : null;
  if (settingKey) {
    const s = await rpc("set_setting", {
      p_client_event_id: randomUUID(), p_level: "organisation", p_scope_id: null, p_key: settingKey, p_value: body || "provided",
    });
    if (!s.ok) return failWith(s.code);
  }
  const r = await rpc("save_message_template", {
    p_client_event_id: cidOf(f), p_location_id: null, p_kind: kind.data, p_language: language.data,
    p_body: settingKey ? null : body || null, p_provider_template_id: templateId || null,
    p_provider_language: approvedIn.success ? approvedIn.data : null,
  });
  return r.ok ? done() : failWith(r.code);
}

/** Records the provider's answer for a text waiting for approval (v6.1 §11.4, D-0209). */
export async function setTemplateApprovalAction(f: FormData): Promise<void> {
  const kind = z.enum(MESSAGE_KINDS as [string, ...string[]]).safeParse(str(f, "kind"));
  const language = z.enum(["en", "ml"]).safeParse(str(f, "language"));
  const status = z.enum(["approved", "rejected"]).safeParse(str(f, "status"));
  if (!kind.success || !language.success || !status.success) return;
  await rpc("set_message_template_approval", {
    p_client_event_id: cidOf(f), p_location_id: null, p_kind: kind.data, p_language: language.data, p_status: status.data,
  });
  revalidatePath("/settings", "layout");
}
