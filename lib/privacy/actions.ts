"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/lib/admin/actions";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";

/**
 * Settings, Privacy (07 §5): data requests by mobile, or by token or booking reference for a
 * visitor without one. Access gives a file, correction uses the normal edit, removal deletes the
 * identity and cannot be undone.
 */

const PATH = "/settings/audit";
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
  const by = str(f, "by");
  if (by === "token" || by === "reference") {
    const r = await rpc("data_request_open_for", { p_client_event_id: cidOf(f), p: by === "token"
      ? { kind: k.data, token: str(f, "token").slice(0, 10), date: str(f, "date").slice(0, 10), location_id: uuid.safeParse(f.get("location_id")).data ?? null }
      : { kind: k.data, reference: str(f, "reference").slice(0, 40) } });
    if (!r.ok) return failWith(r.code);
    revalidatePath(PATH);
    return { ok: true, at: Date.now() };
  }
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

/** The name of a visitor without a mobile, who is not in the register: the normal edit, then the request is done. */
export async function correctNameAction(_: ActionState, f: FormData): Promise<ActionState> {
  const [id, person, first, second] = ["id", "person_id", "cid", "cid2"].map((k) => uuid.safeParse(f.get(k)));
  if (!id!.success || !person!.success || !first!.success || !second!.success) return failWith("invalid_value");
  const name = str(f, "name");
  if (name.length < 1 || name.length > 80) return failWith("invalid_name", "name");
  const r = await rpc("rename_person", { p_client_event_id: first!.data, p_person_id: person!.data, p_name: name });
  if (!r.ok) return failWith(r.code);
  const done = await rpc("data_request_close", { p_client_event_id: second!.data, p_request_id: id!.data });
  if (!done.ok) return failWith(done.code);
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
