/**
 * The Shifts board (D-0122, D-0123): pure helpers shared by the page and its client. The
 * board's rows are the location's shift times: the ones the tenant named for the location,
 * plus any other time a shift on screen uses. With none named, the times the location
 * already uses (patterns, recent shifts) stand in. Columns are days.
 */

/** A row of the board. `id` and `name` are set for a shift time the tenant saved. */
export interface Slot { start: string; end: string; id?: string; name?: string; caps?: SlotCaps }

/** A shift time's default limits, copied onto each shift made on it. Null cap = no limit. */
export interface SlotCaps {
  prebook_cap: number | null; prebook_block: "hard" | "soft";
  walkin_cap: number | null; walkin_block: "hard" | "soft";
  online_cap: number | null; online_block: "hard" | "soft";
}

/** Used only when a location has no shift times, patterns or recent shifts. Fixed, not a setting. */
export const FALLBACK_SLOTS: readonly Slot[] = [
  { start: "09:00", end: "13:00" },
  { start: "14:00", end: "18:00" },
];

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const slotKey = (s: Slot) => `${s.start}-${s.end}`;

const clean = (times: Iterable<Slot>) => {
  const seen = new Map<string, Slot>();
  for (const t of times) {
    const s: Slot = { ...t, start: t.start.slice(0, 5), end: t.end.slice(0, 5) };
    if (!HHMM.test(s.start) || !HHMM.test(s.end) || s.end <= s.start) continue;
    if (!seen.has(slotKey(s))) seen.set(slotKey(s), s);
  }
  return seen;
};
export const bySlotTime = (a: Slot, b: Slot) => (a.start === b.start ? a.end.localeCompare(b.end) : a.start.localeCompare(b.start));

/**
 * The board's rows, earliest first: the saved shift times plus any other time in `onScreen`
 * (so every shift shown has a row). With no saved times, the `history` times stand in, and
 * with none of those, FALLBACK_SLOTS.
 */
export function boardSlots(saved: Iterable<Slot>, onScreen: Iterable<Slot> = [], history: Iterable<Slot> = [], fallback: readonly Slot[] = FALLBACK_SLOTS): Slot[] {
  const rows = clean(saved);
  if (!rows.size) for (const [k, s] of clean(history)) rows.set(k, s);
  for (const [k, s] of clean(onScreen)) if (!rows.has(k)) rows.set(k, s);
  return [...(rows.size ? rows.values() : fallback)].sort(bySlotTime);
}

/** True when two same-day time ranges overlap (end is exclusive). */
export const overlaps = (a: Slot, b: Slot) => a.start < b.end && b.start < a.end;

export interface Placed { date: string; start: string; end: string; providerId: string; counterId: string }

/**
 * The service counter a provider gets when dropped on a slot: their usual counter when it
 * is free, else the first free one. Null when every counter is taken at that time, or the
 * provider already works then (the database refuses both; the board says so first).
 */
export function pickCounter(
  a: { date: string; slot: Slot; providerId: string; usual: string | null; counters: readonly string[]; placed: readonly Placed[] },
): { counterId: string | null; problem: "overlaps_provider" | "overlaps_counter" | null } {
  const sameTime = a.placed.filter((p) => p.date === a.date && overlaps(p, a.slot));
  if (sameTime.some((p) => p.providerId === a.providerId)) return { counterId: null, problem: "overlaps_provider" };
  const busy = new Set(sameTime.map((p) => p.counterId));
  const order = a.usual && a.counters.includes(a.usual) ? [a.usual, ...a.counters.filter((c) => c !== a.usual)] : [...a.counters];
  const free = order.find((c) => !busy.has(c)) ?? null;
  return { counterId: free, problem: free ? null : "overlaps_counter" };
}

/** Each provider's usual counter: the one they work at most often in the given rows. */
export function usualCounters(rows: readonly { providerId: string; counterId: string }[]): Map<string, string> {
  const n = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const m = n.get(r.providerId) ?? new Map<string, number>();
    m.set(r.counterId, (m.get(r.counterId) ?? 0) + 1);
    n.set(r.providerId, m);
  }
  const out = new Map<string, string>();
  for (const [p, m] of n) out.set(p, [...m.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0]![0]);
  return out;
}

export const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Monday of the week holding `iso`. */
export function mondayOf(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return addDays(iso, -((d.getUTCDay() + 6) % 7));
}

/** Two initials for a name's badge: first and last word, skipping titles, so "Dr. A Kumar" reads AK (D-0132). */
export function initials(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const parts = words.filter((w) => !/^(dr|mr|mrs|ms|miss|prof)$/i.test(w));
  const use = parts.length ? parts : words;
  if (!use.length) return "";
  const first = use[0]!, last = use[use.length - 1]!;
  return (use.length > 1 ? first[0]! + last[0]! : first.slice(0, 2)).toUpperCase();
}
