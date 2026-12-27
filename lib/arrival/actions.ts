"use server";

import { promptSchema } from "./prompt";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { pickedSchema } from "@/lib/reasons/schema";
import { overrideOf } from "@/lib/reasons/types";
import { readPayload } from "@/lib/auth/signed";
import { loadShell } from "@/lib/context/shell";
import { formatText, GENERIC_LABELS } from "@/lib/labels/format";
import { messageFor } from "@/lib/server/errors";
import { kickOutbox } from "@/lib/jobs/auth";
import { rpc } from "@/lib/server/rpc";
import { supabaseServer } from "@/lib/supabase/server";
import { referenceFixedPart, type ReferenceFormat } from "@/lib/derivations/check-in-search";
import type { DeskBooking, DeskProvider } from "@/components/arrival/front-desk";

/**
 * Arrival actions (03 §5, 08 phase 4). Each validates with Zod and calls one database
 * function that checks permission and branch, writes the event and projections, audits
 * and broadcasts. Every write carries the screen's client_event_id.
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
const prompt = promptSchema;

export interface TokenView {
  visit_id: string; event_id: string | null; token_series: "main" | "D" | "P"; token_number: number; token: string; kind: string; status: string;
  headcount: number; checked_in_at: string; business_date: string; provider_name: string | null; counter_name: string | null;
  counter_number: number | null; hall_name: string | null; person_name: string | null; booking_reference: string | null;
  ahead: number; median_minutes: number | null; estimate: { minutes: number; low: number; high: number } | null;
  queue_entry_id: string | null; state: string | null; location_name: string; organisation_name: string; location_id: string;
  wa_phone: string | null; template: unknown;
}

/** The chosen counter at this branch (qd_counter cookie): the source of the arrival. */
async function sourceCounter(locationId: string, given?: string): Promise<string | null> {
  if (given && uuid.safeParse(given).success) return given; // the database checks it is at this location
  const [loc, id] = ((await cookies()).get("qd_counter")?.value ?? "").split(":");
  return loc === locationId && id && uuid.safeParse(id).success ? id : null;
}

const checkInInput = z.object({
  cid: uuid, bookingId: uuid, locationId: uuid, counterId: uuid.optional(), switchShiftId: uuid.optional(), headcount: z.number().int().min(1).max(50).default(1), prompt,
});
export async function checkInAction(input: z.input<typeof checkInInput>): Promise<Result<TokenView>> {
  const v = checkInInput.safeParse(input);
  if (!v.success) return fail("invalid_value");
  const i = v.data;
  const r = await call<TokenView>("check_in", {
    p_client_event_id: i.cid, p_booking_id: i.bookingId,
    p: { switch_shift_id: i.switchShiftId ?? null, headcount: i.headcount, source_counter_id: await sourceCounter(i.locationId, i.counterId), prompt: i.prompt ?? null },
  });
  if (r.ok) revalidatePath("/w", "layout");
  return r;
}

export async function declineSwitchAction(cid: string, bookingId: string): Promise<Result<{ ok: true }>> {
  if (!uuid.safeParse(cid).success || !uuid.safeParse(bookingId).success) return fail("not_found");
  return call("decline_switch", { p_client_event_id: cid, p_booking_id: bookingId });
}

const walkInInput = z.object({
  cid: uuid, locationId: uuid, counterId: uuid.optional(), shiftId: uuid,
  personId: uuid.optional(), phone: z.string().regex(/^\+[1-9][0-9]{6,14}$/).optional(), name: z.string().trim().max(80).optional(),
  noMobile: z.boolean().default(false), override: pickedSchema.optional(), consentAgreed: z.boolean().default(false),
  headcount: z.number().int().min(1).max(50).default(1), prompt,
  /** Issued from Book token in the top bar, not at a front desk: no source counter (D-0117). */
  outsideDesk: z.boolean().default(false),
});
export async function walkInAction(input: z.input<typeof walkInInput>): Promise<Result<TokenView>> {
  const v = walkInInput.safeParse(input);
  if (!v.success) return fail("invalid_value");
  const i = v.data;
  if (i.noMobile) {
    // The same server-held 10-second countdown as booking without a mobile (D-0037).
    const shell = await loadShell();
    const uid = shell.kind === "tenant" ? shell.ctx.user.id : null;
    const secret = process.env.SERVER_RPC_SECRET ?? "";
    const p = await readPayload<{ uid: string; at: number }>((await cookies()).get("qd_no_mobile")?.value, secret);
    if (!p || p.uid !== uid || Date.now() - p.at < 10_000) return fail("no_mobile_too_soon");
  }
  const r = await call<TokenView>("walk_in", {
    p_client_event_id: i.cid,
    p: {
      shift_id: i.shiftId, person_id: i.noMobile ? null : i.personId ?? null, phone: i.noMobile ? null : i.phone ?? null,
      name: i.name || null, no_mobile: i.noMobile, ...overrideOf(i.override), consent_agreed: i.consentAgreed,
      headcount: i.headcount, source_counter_id: i.outsideDesk ? null : await sourceCounter(i.locationId, i.counterId), prompt: i.prompt ?? null,
    },
  });
  if (r.ok) {
    if (i.noMobile) (await cookies()).delete("qd_no_mobile");
    revalidatePath("/w", "layout");
  }
  return r;
}

export async function setHeadcountAction(cid: string, visitId: string, headcount: number): Promise<Result<{ headcount: number; event_id: string }>> {
  if (!uuid.safeParse(cid).success || !uuid.safeParse(visitId).success || !Number.isInteger(headcount)) return fail("invalid_headcount");
  return call("set_headcount", { p_client_event_id: cid, p_visit_id: visitId, p_headcount: headcount });
}

export interface OverrunCheck {
  over: boolean; finish_at?: string; limit_at?: string; over_minutes?: number; provider_name?: string;
  alternatives?: { shift_id: string; provider_name: string; counter_name: string; finish_at: string }[];
  /** The next shift of the same provider with a free place, and what this person may do with it. */
  next_shift?: { shift_id: string; business_date: string; starts_at: string; ends_at: string; can_book: boolean; can_move: boolean } | null;
}
export async function overrunCheckAction(shiftId: string): Promise<Result<OverrunCheck>> {
  if (!uuid.safeParse(shiftId).success) return fail("invalid_shift");
  return call("overrun_check", { p_shift_id: shiftId });
}

export async function undoAction(cid: string, eventId: string): Promise<Result<{ ok: true }>> {
  if (!uuid.safeParse(cid).success || !uuid.safeParse(eventId).success) return fail("not_found");
  const r = await call<{ ok: true }>("undo_event", { p_client_event_id: cid, p_event_id: eventId });
  if (r.ok) revalidatePath("/w", "layout");
  return r;
}

export async function correctAction(cid: string, eventId: string, reason: string): Promise<Result<{ ok: true }>> {
  if (!uuid.safeParse(cid).success || !uuid.safeParse(eventId).success) return fail("not_found");
  const r = await call<{ ok: true }>("correct_event", { p_client_event_id: cid, p_event_id: eventId, p_reason: reason.trim().slice(0, 200) });
  // "Ask a manager" is no answer for the manager.
  if (!r.ok && r.code === "cannot_undo") return fail("cannot_correct");
  if (r.ok) revalidatePath("/w", "layout");
  return r;
}

export async function tokenViewAction(visitId: string): Promise<Result<TokenView>> {
  if (!uuid.safeParse(visitId).success) return fail("not_found");
  return call("token_view", { p_visit_id: visitId });
}

export async function findTokenAction(locationId: string, q: string): Promise<Result<TokenView | null>> {
  if (!uuid.safeParse(locationId).success) return fail("not_found");
  return call("find_token", { p_location_id: locationId, p_q: q.slice(0, 12) });
}

export interface WalkInSetup {
  auto_print: boolean;
  /** Providers on shift now (03 §5.2), with walk-in places left. */
  providers: { shift_id: string; provider_name: string; on_now: boolean; waiting: number; walkin_cap: number | null; walkin_block: "hard" | "soft"; walkins: number }[];
}
/** What the walk-in part of Book token needs (D-0117): who is on shift now at this location. */
export async function walkInSetupAction(locationId: string): Promise<Result<WalkInSetup>> {
  if (!uuid.safeParse(locationId).success) return fail("not_found");
  const r = await rpc<WalkInSetup>("front_desk_view", { p_location_id: locationId, p_counter_id: null });
  if (!r.ok) return fail(r.code);
  return {
    ok: true,
    data: {
      auto_print: r.data.auto_print !== false,
      providers: r.data.providers.filter((x) => x.on_now).map((x) => ({
        shift_id: x.shift_id, provider_name: x.provider_name, on_now: x.on_now, waiting: x.waiting,
        walkin_cap: x.walkin_cap, walkin_block: x.walkin_block, walkins: Number(x.walkins),
      })),
    },
  };
}

export interface CheckInSetup {
  business_date: string; auto_print: boolean;
  /** Today's fixed reference start, e.g. "BK-1206-": shown fixed so the desk types only the rest (D-0120). */
  reference_fixed: string;
  booked: DeskBooking[];
  /** Providers on shift now: offered when a booked provider is not on shift (03 §5.1). */
  providers: DeskProvider[];
}
/** What the Check in screen needs (D-0120): today's bookings not yet checked in at this location. */
export async function checkInSetupAction(locationId: string): Promise<Result<CheckInSetup>> {
  if (!uuid.safeParse(locationId).success) return fail("not_found");
  const [r, fmt] = await Promise.all([
    rpc<{ business_date: string; auto_print: unknown; booked: DeskBooking[]; providers: DeskProvider[] }>("front_desk_view", { p_location_id: locationId, p_counter_id: null }),
    (async () => {
      const db = await supabaseServer();
      const { data } = await db.from("settings").select("value").eq("level", "organisation").eq("key", "booking.reference_format").maybeSingle();
      return (data?.value ?? null) as ReferenceFormat | null;
    })(),
  ]);
  if (!r.ok) return fail(r.code);
  return {
    ok: true,
    data: {
      business_date: r.data.business_date, auto_print: r.data.auto_print !== false,
      reference_fixed: referenceFixedPart(fmt, r.data.business_date),
      booked: r.data.booked, providers: r.data.providers.filter((x) => x.on_now),
    },
  };
}
