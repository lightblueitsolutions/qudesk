"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Day, KeptBooking, SendResult } from "@/lib/offline/queue";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";

/** Check-in without internet (06 §5): keep numbers, shifts and bookings while online, send check-ins when back. */

const uuid = z.uuid();
type R<T> = { ok: true; data: T } | { ok: false; code: string };

export async function reserveTokensAction(locationId: string, deviceKey: string): Promise<R<{ organisation: string; location: string; days: (Day & { bookings: KeptBooking[] })[] }>> {
  if (!uuid.safeParse(locationId).success || !uuid.safeParse(deviceKey).success) return { ok: false, code: "invalid_value" };
  return rpc("reserve_tokens", { p_location_id: locationId, p_device_key: deviceKey });
}

const checkIn = z.object({
  device_key: uuid, token_number: z.number().int().positive(), business_date: z.iso.date(), occurred_at: z.iso.datetime({ offset: true }),
  shift_id: uuid, booking_id: uuid.nullable().default(null), name: z.string().trim().min(1).max(80).nullable(), phone: z.string().regex(/^\+[1-9][0-9]{6,14}$/).nullable(),
  no_mobile: z.boolean(), headcount: z.number().int().min(1).max(50), consent_agreed: z.boolean().default(false), source_counter_id: uuid.nullable(),
}).refine((v) => v.booking_id !== null || v.name !== null);

export async function offlineCheckInAction(cid: string, locationId: string, p: unknown): Promise<SendResult> {
  const v = checkIn.safeParse(p);
  const r: R<{ review: string[]; day_over: boolean }> = !uuid.safeParse(cid).success || !uuid.safeParse(locationId).success || !v.success
    ? { ok: false, code: "invalid_value" }
    : await rpc("offline_check_in", { p_client_event_id: cid, p_location_id: locationId, p: v.data });
  return r.ok ? r : { ...r, message: (await failWith(r.code)).error };
}

export async function offlineReviewDoneAction(cid: string, replayId: string): Promise<R<{ ok: true }>> {
  if (!uuid.safeParse(cid).success || !uuid.safeParse(replayId).success) return { ok: false, code: "invalid_value" };
  const r = await rpc<{ ok: true }>("offline_review_done", { p_client_event_id: cid, p_replay_id: replayId });
  if (r.ok) revalidatePath("/live");
  return r;
}
