"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/lib/admin/actions";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";
import { changedParts, letterheadFrom } from "./letterhead";

/** Letterhead (v8.1 §8.14, D-0463). The database checks everything again, keeps only what differs, and audits. */
const uuid = z.uuid();
const cidOf = (f: FormData) => { const v = uuid.safeParse(f.get("cid")); return v.success ? v.data : randomUUID(); };
const done = (): ActionState => { revalidatePath("/settings", "layout"); return { ok: true, at: Date.now() }; };

export async function saveLetterheadAction(_: ActionState, f: FormData): Promise<ActionState> {
  const of = z.union([z.literal(""), uuid]).safeParse(f.get("location_id") ?? "");
  if (!of.success) return failWith("not_found");
  let was: unknown;
  try { was = JSON.parse(String(f.get("was"))); } catch { return failWith("invalid_setting"); }
  const r = await rpc("save_letterhead", { p_client_event_id: cidOf(f), p_location_id: of.data || null, p: changedParts(letterheadFrom(f), was) });
  return r.ok ? done() : failWith(r.code);
}

export async function deleteLetterheadAction(_: ActionState, f: FormData): Promise<ActionState> {
  const of = uuid.safeParse(f.get("id"));
  if (!of.success) return failWith("not_found");
  const r = await rpc("delete_letterhead", { p_client_event_id: cidOf(f), p_location_id: of.data });
  return r.ok ? done() : failWith(r.code);
}
