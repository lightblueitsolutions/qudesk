"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/app/actions/admin";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";

/**
 * Settings, Privacy (07 §5): data requests by mobile. Access gives a file, correction
 * uses the normal edit, removal deletes the identity and cannot be undone.
 */

const PATH = "/settings/privacy";
const uuid = z.uuid();
const kind = z.enum(["access", "correction", "removal"]);
const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v.trim() : "";
};
const cidOf = (f: FormData) => {
  const v = uuid.safeParse(f.get("cid"));
  return v.success ? v.data : randomUUID();
};

export async function openRequestAction(_: ActionState, f: FormData): Promise<ActionState> {
  const k = kind.safeParse(str(f, "kind"));
  if (!k.success) return failWith("invalid_value", "kind");
  const phone = `${str(f, "phone_cc")}${str(f, "phone").replace(/[\s-]/g, "")}`;
  if (!/^\+[1-9][0-9]{6,14}$/.test(phone)) return failWith("invalid_phone", "phone");
  const r = await rpc("data_request_open", { p_client_event_id: cidOf(f), p_phone: phone, p_kind: k.data });
  if (!r.ok) return failWith(r.code);
  revalidatePath(PATH);
  return { ok: true, at: Date.now() };
}

export async function closeRequestAction(_: ActionState, f: FormData): Promise<ActionState> {
  const id = uuid.safeParse(f.get("id"));
  if (!id.success) return failWith("invalid_value");
  const r = await rpc("data_request_close", { p_client_event_id: cidOf(f), p_request_id: id.data });
  if (!r.ok) return failWith(r.code);
  revalidatePath(PATH);
  return { ok: true, at: Date.now() };
}

export async function removeRequestAction(requestId: string, clientEventId: string): Promise<ActionState> {
  const id = uuid.safeParse(requestId);
  const c = uuid.safeParse(clientEventId);
  if (!id.success || !c.success) return failWith("invalid_value");
  const r = await rpc("data_request_remove", { p_client_event_id: c.data, p_request_id: id.data });
  if (!r.ok) return failWith(r.code);
  revalidatePath(PATH);
  return { ok: true, at: Date.now() };
}
