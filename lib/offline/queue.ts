/**
 * Check-in without internet (06 §5): the pure part, shared by the desk and its tests. The
 * device keeps today and the next days with shifts, each with its numbers, shifts and
 * bookings. A check-in belongs to the business day it happens in, takes one number of that
 * day and is sent when the connection is back. Names and mobiles are kept apart (`Who`),
 * because only they are locked on the device.
 */

import { escapeHtml } from "@/lib/format/escape";

export interface OfflineShift { shift_id: string; provider_id: string; provider: string; prefix: string | null; counter: string | null; starts_at: string; ends_at: string }
/** One business day; `starts_at` and `ends_at` are the moments it begins and ends at the branch. */
export interface Day { business_date: string; /** Missing on a desk saved before D-0384. */ token_digits?: number; starts_at: string; ends_at: string; numbers: number[]; shifts: OfflineShift[] }
export interface KeptBooking { booking_id: string; reference: string; name: string | null; mobile: string | null; shift_id: string; at: string }
export interface Desk { entity_id: string; location_id: string; organisation: string; location: string; days: Day[];
  /** The last save, by the branch's clock, and how far that clock was ahead of this computer's (negative: behind). */
  saved_at: string; clock_ms: number;
}

export type CheckInState = "waiting" | "refused" | "sent";
export interface CheckIn {
  cid: string; entity_id: string; location_id: string; business_date: string; token_number: number;
  /** As it is printed and called, with the provider's letter. */
  token: string;
  occurred_at: string; shift_id: string; booking_id: string | null; headcount: number;
  /** Who was signed in when it was made; null on a desk nobody is signed in to. */
  made_by: string | null;
  state: CheckInState;
  /** Why it was refused, or not sent yet, in a sentence. */
  note: string | null;
  /** What the desk has to look at after it was sent. */
  review: string[]; day_over: boolean;
}
/** The part of a check-in that is locked on the device. */
export interface Who { name: string; phone: string | null; consent: boolean; provider: string; prefix: string | null }

export type SendResult = { ok: true; data: { review?: string[]; day_over?: boolean } } | { ok: false; code: string; message?: string };
/** What the branch gives a desk to keep. */
export type DeskAnswer = { ok: true; data: {
  now: string; user_id: string; idle_hours: number; signed_out_at: string | null; organisation: string; location: string; days: (Day & { bookings: KeptBooking[] })[];
} } | { ok: false; code: string; message?: string };
export type Outcome = { kind: "done"; review: string[]; day_over: boolean } | { kind: "refused"; note: string } | { kind: "retry"; note: string };

/** Answers that no later try can change. Everything else waits: a right, a sign-in or the database can come back. */
const FINAL = new Set(["invalid_value", "invalid_date", "offline_day_ahead", "reservation_unknown", "reservation_used", "invalid_shift", "invalid_phone", "invalid_name", "invalid_person", "not_found"]);

export function outcomeOf(r: SendResult): Outcome {
  if (r.ok) return { kind: "done", review: r.data.review ?? [], day_over: r.data.day_over ?? false };
  const note = r.message ?? "It could not be sent.";
  return FINAL.has(r.code) ? { kind: "refused", note } : { kind: "retry", note };
}

/** Two clocks may differ by this much without anybody caring. */
export const CLOCK_LEEWAY_MS = 5 * 60_000;

/** The time at the branch: this computer's clock, put right by the difference at the last save. A clock that somebody has set right since is believed. */
export function deskNow(desk: Pick<Desk, "saved_at" | "clock_ms">, now: Date): Date {
  const saved = new Date(desk.saved_at).getTime() - CLOCK_LEEWAY_MS;
  const right = now.getTime() + desk.clock_ms;
  return new Date(right < saved && now.getTime() >= saved ? now.getTime() : right);
}

/** The day `now` falls in. A clock that stands before the last save is wrong, and would date people into the past. */
export function dayFor(desk: Desk, now: Date): { day: Day } | { problem: "clock" | "no_day" } {
  const t = deskNow(desk, now).getTime();
  if (t < new Date(desk.saved_at).getTime() - CLOCK_LEEWAY_MS) return { problem: "clock" };
  const day = desk.days.find((d) => new Date(d.starts_at).getTime() <= t && t < new Date(d.ends_at).getTime());
  return day ? { day } : { problem: "no_day" };
}

/** The numbers of a day that no check-in on this device has taken, lowest first. */
export function freeNumbers(day: Day, taken: { business_date: string; token_number: number }[]): number[] {
  const used = new Set(taken.filter((x) => x.business_date === day.business_date).map((x) => x.token_number));
  return day.numbers.filter((n) => !used.has(n));
}

/** Checks the form. The number is taken when the check-in is saved, so that two windows never take the same one. */
export function prepareCheckIn(desk: Desk, day: Day, input: {
  cid: string; shiftId: string; name: string; phone: string | null; headcount: number; consent: boolean; now: Date; booking: KeptBooking | null; by: string | null;
}): { record: Omit<CheckIn, "token_number" | "token">; who: Who } | { error: "invalid_shift" | "invalid_name" | "invalid_phone" } {
  const shift = day.shifts.find((s) => s.shift_id === input.shiftId);
  if (!shift) return { error: "invalid_shift" };
  const name = (input.booking ? input.booking.name ?? "" : input.name).trim();
  if (!input.booking && (!name || name.length > 80)) return { error: "invalid_name" };
  const phone = input.booking ? null : input.phone;
  if (phone !== null && !/^\+[1-9][0-9]{6,14}$/.test(phone)) return { error: "invalid_phone" };
  return {
    record: {
      cid: input.cid, entity_id: desk.entity_id, location_id: desk.location_id, business_date: day.business_date, occurred_at: deskNow(desk, input.now).toISOString(),
      shift_id: shift.shift_id, booking_id: input.booking?.booking_id ?? null, headcount: Math.min(50, Math.max(1, Math.round(input.headcount) || 1)), made_by: input.by,
      state: "waiting", note: null, review: [], day_over: false,
    },
    who: { name, phone, consent: phone !== null && input.consent, provider: shift.provider, prefix: shift.prefix },
  };
}

/** What is sent for one check-in (the device key travels with it). */
export function replayPayload(c: CheckIn, who: Who, deviceKey: string, sourceCounterId: string | null): Record<string, unknown> {
  return {
    device_key: deviceKey, token_number: c.token_number, business_date: c.business_date, occurred_at: c.occurred_at, shift_id: c.shift_id, booking_id: c.booking_id,
    name: c.booking_id ? null : who.name, phone: who.phone, no_mobile: c.booking_id === null && who.phone === null, headcount: c.headcount,
    consent_agreed: who.consent, made_by: c.made_by, source_counter_id: sourceCounterId,
  };
}

/** Bookings by the start of a word of the name, by digits of the mobile or by a part of the reference; the earliest first. */
export function findBookings(list: KeptBooking[], q: string, used: ReadonlySet<string>): KeptBooking[] {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  return list
    .filter((b) => !used.has(b.booking_id) && ((b.name ?? "").toLowerCase().split(/\s+/).some((w) => w.startsWith(s)) || (b.name ?? "").toLowerCase().startsWith(s)
      || b.reference.toLowerCase().includes(s) || (/^\d{3,}$/.test(s) && (b.mobile ?? "").endsWith(s))))
    .sort((a, b) => a.at.localeCompare(b.at));
}

/** The local token print: token, provider, time and place only (no name, no phone). */
export function tokenHtml(p: { token: string; provider: string }, desk: Pick<Desk, "organisation" | "location">, whenText: string, words: { token: string; provider: string }, nonce = ""): string {
  const esc = escapeHtml;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(words.token)} ${esc(p.token)}</title>
<style${nonce ? ` nonce="${esc(nonce)}"` : ""}>@page{size:80mm 120mm;margin:0}html{margin:0}body{width:72mm;margin:0 auto;padding:3mm 0;font-family:system-ui,sans-serif;text-align:center}
.n{font-size:56px;font-weight:800;margin:8px 0}.s{font-size:13px}.r{border-top:1px dashed #000;margin:8px 0}</style></head>
<body><div class="s">${esc(desk.organisation)}</div><div class="s">${esc(desk.location)}</div><div class="r"></div>
<div class="s">${esc(words.token)}</div><div class="n">${esc(p.token)}</div><div class="s">${esc(words.provider)}: ${esc(p.provider)}</div>
<div class="s">${esc(whenText)}</div><div class="r"></div><div class="s">Checked in offline</div></body></html>`; // style-ok: print template colours
}
