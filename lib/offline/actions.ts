"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Reservation } from "@/lib/offline/queue";
import { rpc } from "@/lib/server/rpc";

/** Offline check-in (06 §5): reserve numbers while online, replay check-ins when back. */

const uuid = z.uuid();
type R<T> = { ok: true; data: T } | { ok: false; code: string };

export async function reserveTokensAction(locationId: string, deviceKey: string): Promise<R<Omit<Reservation, "location_id" | "saved_at">>> {
  if (!uuid.safeParse(locationId).success || !uuid.safeParse(deviceKey).success) return { ok: false, code: "invalid_value" };
  return rpc("reserve_tokens", { p_location_id: locationId, p_device_key: deviceKey });
}

const replay = z.object({
  device_key: uuid, token_number: z.number().int().positive(), business_date: z.iso.date(), occurred_at: z.iso.datetime({ offset: true }),
  shift_id: uuid, name: z.string().trim().min(1).max(80), phone: z.string().regex(/^\+[1-9][0-9]{6,14}$/).nullable(), no_mobile: z.boolean(),
  headcount: z.number().int().min(1).max(50), consent_agreed: z.boolean().default(false), source_counter_id: uuid.nullable(),
});

export async function offlineCheckInAction(cid: string, locationId: string, p: unknown): Promise<R<{ visit_id: string; token_number: number; review: string[] }>> {
  const v = replay.safeParse(p);
  if (!uuid.safeParse(cid).success || !uuid.safeParse(locationId).success || !v.success) return { ok: false, code: "invalid_value" };
  return rpc("offline_check_in", { p_client_event_id: cid, p_location_id: locationId, p: v.data });
}

export async function offlineReviewDoneAction(cid: string, replayId: string): Promise<R<{ ok: true }>> {
  if (!uuid.safeParse(cid).success || !uuid.safeParse(replayId).success) return { ok: false, code: "invalid_value" };
  const r = await rpc<{ ok: true }>("offline_review_done", { p_client_event_id: cid, p_replay_id: replayId });
  if (r.ok) revalidatePath("/live");
  return r;
}
