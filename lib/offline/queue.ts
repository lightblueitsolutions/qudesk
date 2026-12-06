/**
 * Offline check-in (06 §5): the pure part, shared by the desk and its tests. The device
 * keeps today's reserved numbers and open shifts, takes a number per offline check-in and
 * queues the check-in for replay, oldest first, one at a time.
 */

export interface OfflineShift { shift_id: string; provider_id: string; provider: string; counter: string | null; starts_at: string; ends_at: string }
export interface Reservation {
  location_id: string;
  business_date: string;
  numbers: number[];
  shifts: OfflineShift[];
  organisation: string;
  location: string;
  saved_at: string;
}
export interface PendingCheckIn {
  cid: string;
  location_id: string;
  token_number: number;
  business_date: string;
  occurred_at: string;
  shift_id: string;
  provider: string;
  name: string;
  phone: string | null;
  headcount: number;
  consent: boolean;
}
export type ReplayOutcome =
  | { kind: "done"; review: string[] }
  | { kind: "refused"; code: string }
  | { kind: "retry" };

/** Codes that will never succeed on a retry: the item is shown to staff and dropped. */
const FINAL = new Set(["invalid_value", "offline_day_over", "reservation_unknown", "reservation_used", "invalid_shift", "invalid_phone", "invalid_name", "forbidden", "location_forbidden"]);

export function outcomeOf(r: { ok: true; data: { review?: string[] } } | { ok: false; code: string }): ReplayOutcome {
  if (r.ok) return { kind: "done", review: r.data.review ?? [] };
  return FINAL.has(r.code) ? { kind: "refused", code: r.code } : { kind: "retry" };
}

/** Takes the lowest unused reserved number, or null when all are used. */
export function takeNumber(res: Reservation, pending: PendingCheckIn[]): number | null {
  const used = new Set(pending.filter((p) => p.location_id === res.location_id && p.business_date === res.business_date).map((p) => p.token_number));
  return res.numbers.find((n) => !used.has(n)) ?? null;
}

export function makeCheckIn(res: Reservation, pending: PendingCheckIn[], input: {
  cid: string; shiftId: string; name: string; phone: string | null; headcount: number; consent: boolean; now: Date;
}): PendingCheckIn | { error: "no_numbers" | "invalid_shift" | "invalid_name" | "invalid_phone" } {
  const shift = res.shifts.find((s) => s.shift_id === input.shiftId);
  if (!shift) return { error: "invalid_shift" };
  const name = input.name.trim();
  if (!name || name.length > 80) return { error: "invalid_name" };
  if (input.phone !== null && !/^\+[1-9][0-9]{6,14}$/.test(input.phone)) return { error: "invalid_phone" };
  const n = takeNumber(res, pending);
  if (n === null) return { error: "no_numbers" };
  return {
    cid: input.cid, location_id: res.location_id, token_number: n, business_date: res.business_date, occurred_at: input.now.toISOString(),
    shift_id: shift.shift_id, provider: shift.provider, name, phone: input.phone, headcount: Math.min(50, Math.max(1, Math.round(input.headcount) || 1)),
    consent: input.consent,
  };
}

/** The server payload for one replay (the device key travels with it). */
export function replayPayload(p: PendingCheckIn, deviceKey: string, sourceCounterId: string | null): Record<string, unknown> {
  return {
    device_key: deviceKey, token_number: p.token_number, business_date: p.business_date, occurred_at: p.occurred_at, shift_id: p.shift_id,
    name: p.name, phone: p.phone, no_mobile: p.phone === null, headcount: p.headcount, consent: p.consent, source_counter_id: sourceCounterId,
  };
}

/** The local token print: number, provider, time and place only (no name, no phone). */
export function tokenHtml(p: PendingCheckIn, res: Reservation, timeText: string, words: { token: string; provider: string }, nonce = ""): string {
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(words.token)} ${p.token_number}</title>
<style${nonce ? ` nonce="${esc(nonce)}"` : ""}>@page{size:80mm 120mm;margin:0}html{margin:0}body{width:72mm;margin:0 auto;padding:3mm 0;font-family:system-ui,sans-serif;text-align:center}
.n{font-size:56px;font-weight:800;margin:8px 0}.s{font-size:13px}.r{border-top:1px dashed #000;margin:8px 0}</style></head>
<body><div class="s">${esc(res.organisation)}</div><div class="s">${esc(res.location)}</div><div class="r"></div>
<div class="s">${esc(words.token)}</div><div class="n">${p.token_number}</div><div class="s">${esc(words.provider)}: ${esc(p.provider)}</div>
<div class="s">${esc(timeText)} · ${esc(res.business_date)}</div><div class="r"></div><div class="s">Checked in offline</div></body></html>`; // style-ok: print template colours
}
