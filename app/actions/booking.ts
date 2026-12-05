"use server";

import { createHash, randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { readPayload, signPayload } from "@/lib/auth/signed";
import { loadShell } from "@/lib/context/shell";
import type { BracketInputs } from "@/lib/derivations/bracket-fill";
import { formatText, GENERIC_LABELS } from "@/lib/labels/format";
import { messageFor } from "@/lib/server/errors";
import { kickOutbox } from "@/lib/jobs/auth";
import { rpc } from "@/lib/server/rpc";

/**
 * Register and booking actions (03 §2, 08 phase 3). The browser calls these directly;
 * each validates with Zod and calls one database function that checks permission and
 * branch again, writes the event and audits. Results are plain data or a message in the
 * tenant's words.
 */

export type Result<T> = { ok: true; data: T } | { ok: false; error: string; code: string };

async function fail(code: string): Promise<{ ok: false; error: string; code: string }> {
  const shell = await loadShell();
  const labels = shell.kind === "tenant" ? shell.ctx.labels : GENERIC_LABELS;
  return { ok: false, error: formatText(messageFor(code), labels), code };
}

async function call<T>(fn: string, args: Record<string, unknown>): Promise<Result<T>> {
  const r = await rpc<T>(fn, args);
  if (r.ok) kickOutbox();
  return r.ok ? { ok: true, data: r.data } : fail(r.code);
}

const uuid = z.uuid();
const date = z.iso.date();
const phone = z.string().regex(/^\+[1-9][0-9]{6,14}$/);
const cid = () => randomUUID();
const NO_MOBILE_COOKIE = "qd_no_mobile";
/** Fixed by the spec (05 #6): the form unlocks 10 seconds after the link is pressed. */
const NO_MOBILE_SECONDS = 10;

function secret(): string {
  const s = process.env.SERVER_RPC_SECRET;
  if (!s) throw new Error("SERVER_RPC_SECRET is not set");
  return s;
}

async function userId(): Promise<string | null> {
  const shell = await loadShell();
  return shell.kind === "tenant" ? shell.ctx.user.id : null;
}

// ---------------------------------------------------------------- reads

export interface LookupPerson { id: string; name: string | null; last_date: string | null; last_provider: string | null }
export async function lookupMobileAction(locationId: string, mobile: string): Promise<Result<{ persons: LookupPerson[] }>> {
  if (!uuid.safeParse(locationId).success || !phone.safeParse(mobile).success) return fail("invalid_phone");
  return call("desk_contact_lookup", { p_location_id: locationId, p_phone: mobile });
}

export interface DayShift {
  shift_id: string; provider_id: string; provider_name: string; counter_id: string;
  starts_at: string; ends_at: string; prebook_cap: number | null; prebook_block: "hard" | "soft";
  walkin_cap: number | null; online_cap: number | null; booked: number;
}
export async function bookingDayAction(locationId: string, day: string): Promise<Result<DayShift[]>> {
  if (!uuid.safeParse(locationId).success || !date.safeParse(day).success) return fail("invalid_date");
  return call("booking_day", { p_location_id: locationId, p_date: day });
}

interface RawInputs {
  starts_at: string; ends_at: string; is_today: boolean; now: string; walkin_cap: number | null;
  median_minutes: number | null; target_minutes: number; today_median_minutes: number | null; served_today: number;
  late_start_minutes: number; show_up_rate: number; drift: Record<string, number> | null; walkins_history: number[] | null;
  waiting_now: number; booked: { bracket_start: string; count: number }[];
}
/** The inputs for bracket fill; the browser runs the same pure derivation the tests check. */
export async function bracketInputsAction(shiftId: string): Promise<Result<BracketInputs>> {
  if (!uuid.safeParse(shiftId).success) return fail("invalid_shift");
  const r = await call<RawInputs>("bracket_inputs", { p_shift_id: shiftId });
  if (!r.ok) return r;
  const x = r.data;
  return {
    ok: true,
    data: {
      startsAt: x.starts_at, endsAt: x.ends_at, isToday: x.is_today, now: x.now, walkinCap: x.walkin_cap,
      medianMinutes: x.median_minutes, targetMinutes: x.target_minutes, todayMedianMinutes: x.today_median_minutes,
      servedToday: x.served_today, lateStartMinutes: x.late_start_minutes, showUpRate: x.show_up_rate, drift: x.drift,
      walkinsHistory: x.walkins_history, waitingNow: x.waiting_now,
      booked: x.booked.map((b) => ({ bracketStart: b.bracket_start, count: b.count })),
    },
  };
}

// ---------------------------------------------------------------- no-mobile countdown

/**
 * Starts the fixed 10-second countdown (03 §2, #6). The start time is held in a signed
 * cookie so the server, not the browser, decides when the countdown has run.
 */
export async function startNoMobileAction(): Promise<Result<{ seconds: number }>> {
  const uid = await userId();
  if (!uid) return fail("not_signed_in");
  const jar = await cookies();
  jar.set(NO_MOBILE_COOKIE, await signPayload({ uid, at: Date.now() }, 30 * 60, secret()), {
    httpOnly: true, secure: true, sameSite: "strict", path: "/", maxAge: 30 * 60,
  });
  return { ok: true, data: { seconds: NO_MOBILE_SECONDS } };
}

async function noMobileReady(): Promise<boolean> {
  const uid = await userId();
  const p = await readPayload<{ uid: string; at: number }>((await cookies()).get(NO_MOBILE_COOKIE)?.value, secret());
  return !!p && p.uid === uid && Date.now() - p.at >= NO_MOBILE_SECONDS * 1000;
}

// ---------------------------------------------------------------- writes

const bookInput = z.object({
  cid: uuid,
  locationId: uuid,
  personId: uuid.optional(),
  phone: phone.optional(),
  name: z.string().trim().max(80).optional(),
  noMobile: z.boolean().default(false),
  shiftId: uuid,
  bracketStart: z.iso.datetime({ offset: true }),
  overrideReason: z.string().trim().max(200).optional(),
  consent: z.boolean().default(false),
  quieter: z.object({ offered: z.string(), taken: z.boolean() }).optional(),
});
export type BookInput = z.input<typeof bookInput>;

export interface Booked {
  booking_id: string; reference: string; business_date: string; bracket_start: string; no_mobile: boolean;
  provider_name: string; location_name: string; organisation_name: string; template: unknown;
}

/** The source counter is the counter this user chose today at this branch, if any (03 §2 Source). */
async function sourceCounter(locationId: string): Promise<string | null> {
  const [loc, id] = ((await cookies()).get("qd_counter")?.value ?? "").split(":");
  return loc === locationId && id && uuid.safeParse(id).success ? id : null;
}

export async function bookAction(input: BookInput): Promise<Result<Booked>> {
  const v = bookInput.safeParse(input);
  if (!v.success) return fail("invalid_value");
  const i = v.data;
  if (i.noMobile && !(await noMobileReady())) return fail("no_mobile_too_soon");
  const r = await call<Booked>("book", {
    p_client_event_id: i.cid,
    p: {
      person_id: i.noMobile ? null : i.personId ?? null,
      phone: i.noMobile ? null : i.phone ?? null,
      name: i.name || null,
      no_mobile: i.noMobile,
      shift_id: i.shiftId,
      bracket_start: i.bracketStart,
      source_counter_id: await sourceCounter(i.locationId),
      override_reason: i.overrideReason || null,
      consent: i.consent,
      quieter: i.quieter ?? null,
    },
  });
  if (r.ok) {
    if (i.noMobile) (await cookies()).delete(NO_MOBILE_COOKIE);
    revalidatePath("/bookings");
  } else if (r.code === "same_day_too_soon") {
    // The refusal rolled back with the booking; record it on its own for report 2.
    // The id is derived from the attempt's id, so a retried attempt is counted once.
    const h = createHash("sha256").update(`refusal:${i.cid}`).digest("hex");
    const refusalId = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
    await rpc("log_refusal", {
      p_client_event_id: refusalId, p_location_id: i.locationId, p_code: "same_day_too_soon",
      p_counter_id: await sourceCounter(i.locationId),
    });
  }
  return r;
}

export async function cancelBookingAction(bookingId: string, reason: string, clientEventId?: string): Promise<Result<{ ok: true }>> {
  if (!uuid.safeParse(bookingId).success) return fail("not_found");
  const r = await call<{ ok: true }>("cancel_booking", { p_client_event_id: clientEventId ?? cid(), p_booking_id: bookingId, p_reason: reason.trim() });
  if (r.ok) revalidatePath("/bookings");
  return r;
}

export async function moveBookingAction(
  bookingId: string, to: { shiftId: string; bracketStart: string; overrideReason?: string }, clientEventId?: string,
): Promise<Result<{ booking_id: string; reference: string }>> {
  if (!uuid.safeParse(bookingId).success || !uuid.safeParse(to.shiftId).success) return fail("invalid_shift");
  const r = await call<{ booking_id: string; reference: string }>("move_booking", {
    p_client_event_id: clientEventId ?? cid(), p_booking_id: bookingId,
    p: { shift_id: to.shiftId, bracket_start: to.bracketStart, override_reason: to.overrideReason?.trim() || null },
  });
  if (r.ok) revalidatePath("/bookings");
  return r;
}

export interface CallItem {
  id: string; booking_id: string; reference: string; business_date: string; bracket_start: string;
  provider_name: string; person_name: string | null; phone: string | null; wa_phone: string | null; reached_at: string | null;
}
export async function callListAction(locationId: string): Promise<Result<CallItem[]>> {
  if (!uuid.safeParse(locationId).success) return fail("not_found");
  return call("call_list", { p_location_id: locationId });
}

export async function markReachedAction(itemId: string, reached: boolean): Promise<Result<{ ok: true }>> {
  if (!uuid.safeParse(itemId).success) return fail("not_found");
  const r = await call<{ ok: true }>("mark_call_reached", { p_client_event_id: cid(), p_item_id: itemId, p_reached: reached });
  if (r.ok) revalidatePath("/bookings");
  return r;
}

// ---------------------------------------------------------------- register

export interface RegisterContact {
  contact_id: string; phone: string | null;
  persons: { id: string; name: string | null }[];
  history: { reference: string; business_date: string; person_name: string | null; location_name: string; provider_name: string; status: string; outcome: string | null }[];
  consents: { given: boolean; source: string; created_at: string }[] | null;
}
export async function registerContactAction(contactId: string): Promise<Result<RegisterContact>> {
  if (!uuid.safeParse(contactId).success) return fail("not_found");
  return call("register_contact", { p_contact_id: contactId });
}

export async function renamePersonAction(personId: string, name: string): Promise<Result<{ ok: true }>> {
  if (!uuid.safeParse(personId).success) return fail("not_found");
  const r = await call<{ ok: true }>("rename_person", { p_client_event_id: cid(), p_person_id: personId, p_name: name });
  if (r.ok) revalidatePath("/register");
  return r;
}

export async function mergePersonsAction(keepId: string, dropId: string): Promise<Result<{ bookings_moved: number }>> {
  if (!uuid.safeParse(keepId).success || !uuid.safeParse(dropId).success) return fail("not_found");
  const r = await call<{ bookings_moved: number }>("merge_persons", { p_client_event_id: cid(), p_keep_id: keepId, p_drop_id: dropId });
  if (r.ok) revalidatePath("/register");
  return r;
}

export async function shiftDatesAction(locationId: string, from: string): Promise<Result<string[]>> {
  if (!uuid.safeParse(locationId).success || !date.safeParse(from).success) return fail("invalid_date");
  return call("shift_dates", { p_location_id: locationId, p_from: from, p_count: 6 });
}
