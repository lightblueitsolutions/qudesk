/**
 * Bracket fill (03 §3): the expected rush per 30-minute bracket of one shift. Pure; the
 * database supplies the inputs (`bracket_inputs`). Advice only: nothing here ever blocks a
 * booking (non-negotiable 10).
 */

export const BRACKET_MINUTES = 30;

export type Band = "green" | "blue" | "amber" | "red" | "black";

export interface BracketInputs {
  startsAt: string;
  endsAt: string;
  /** Median service minutes over the last 30 days; null until 30 days of data exist. */
  medianMinutes: number | null;
  targetMinutes: number;
  /** Today's median, used once the provider has served 5 today. */
  todayMedianMinutes?: number | null;
  servedToday?: number;
  /** Median of first call minus shift start over the last 8 same-weekday shifts (0 until 4 exist). */
  lateStartMinutes: number;
  /** Show-up rate for this weekday, 0..1 (1 until there is history). */
  showUpRate: number;
  /** Share of booked visitors arriving k brackets from their chosen one, e.g. { "-1": 0.1, "0": 0.8, "1": 0.1 }. Null = all on time. */
  drift: Record<string, number> | null;
  /** Average walk-ins per bracket index on this weekday (last 4 weeks); null until 4 weeks exist. */
  walkinsHistory: number[] | null;
  walkinCap: number | null;
  /** Bookings per bracket start (ISO). */
  booked: { bracketStart: string; count: number }[];
  /** Today only: the real waiting queue now, and the current time. */
  isToday?: boolean;
  now?: string;
  waitingNow?: number;
}

export interface BracketFill {
  index: number;
  start: string;
  end: string;
  capacity: number;
  booked: number;
  expectedBooked: number;
  walkins: number;
  carryIn: number;
  load: number;
  /** Fill as a fraction (2 = 200%); Infinity when capacity is 0 and anything is expected. */
  fill: number;
  percent: number;
  band: Band;
  lateStartApplied: number;
}

export function bandFor(fill: number): Band {
  if (fill >= 1) return "black";
  if (fill >= 0.7) return "red";
  if (fill >= 0.4) return "amber";
  if (fill >= 0.1) return "blue";
  return "green";
}

const ms = (iso: string) => new Date(iso).getTime();
const iso = (t: number) => new Date(t).toISOString();

/** The 30-minute brackets of a shift; the last one may be shorter. */
export function brackets(startsAt: string, endsAt: string): { start: string; end: string; minutes: number }[] {
  const out: { start: string; end: string; minutes: number }[] = [];
  for (let t = ms(startsAt); t < ms(endsAt); t += BRACKET_MINUTES * 60_000) {
    const end = Math.min(t + BRACKET_MINUTES * 60_000, ms(endsAt));
    out.push({ start: iso(t), end: iso(end), minutes: (end - t) / 60_000 });
  }
  return out;
}

export function computeBracketFill(input: BracketInputs): BracketFill[] {
  const list = brackets(input.startsAt, input.endsAt);
  const n = list.length;
  const useToday = (input.servedToday ?? 0) >= 5 && input.todayMedianMinutes;
  const median = useToday ? input.todayMedianMinutes! : input.medianMinutes ?? input.targetMinutes;
  const bookedAt = list.map((b) => input.booked.filter((x) => ms(x.bracketStart) === ms(b.start)).reduce((a, x) => a + x.count, 0));

  // Spread expected booked arrivals by drift.
  const expected = new Array<number>(n).fill(0);
  const drift = input.drift && Object.keys(input.drift).length ? input.drift : { "0": 1 };
  bookedAt.forEach((count, i) => {
    if (!count) return;
    const shown = count * input.showUpRate;
    for (const [k, share] of Object.entries(drift)) {
      const j = Math.min(n - 1, Math.max(0, i + Number(k)));
      expected[j]! += shown * share;
    }
  });

  const walkins = list.map((_, i) =>
    input.walkinsHistory ? input.walkinsHistory[i] ?? 0 : input.walkinCap ? input.walkinCap / n : 0);

  const nowMs = input.isToday && input.now ? ms(input.now) : null;
  const out: BracketFill[] = [];
  let carry = 0;
  let liveStarted = false;
  list.forEach((b, i) => {
    if (nowMs !== null && ms(b.end) <= nowMs) return; // past brackets drop out today
    if (nowMs !== null && !liveStarted) {
      carry = input.waitingNow ?? 0; // the real queue is the carry-over
      liveStarted = true;
    }
    const lateStartApplied = i === 0 ? Math.min(b.minutes, Math.max(0, input.lateStartMinutes)) : 0;
    const capacity = Math.max(0, Math.floor((b.minutes - lateStartApplied) / median));
    const load = expected[i]! + walkins[i]! + carry;
    const fill = capacity === 0 ? (load > 0 ? Infinity : 1) : load / capacity;
    out.push({
      index: i, start: b.start, end: b.end, capacity, booked: bookedAt[i]!, expectedBooked: expected[i]!, walkins: walkins[i]!,
      carryIn: carry, load, fill, percent: Number.isFinite(fill) ? Math.round(fill * 100) : 999, band: capacity === 0 ? "black" : bandFor(fill), lateStartApplied,
    });
    carry = Math.max(0, load - capacity);
  });
  return out;
}

/** The nearest bracket that is amber or quieter, when the chosen one is red or black (03 §3.3). */
export function quieterSuggestion(fills: BracketFill[], chosenStart: string, isAllowed: (b: BracketFill) => boolean = () => true): BracketFill | null {
  const i = fills.findIndex((f) => ms(f.start) === ms(chosenStart));
  if (i < 0) return null;
  if (fills[i]!.band !== "red" && fills[i]!.band !== "black") return null;
  let best: BracketFill | null = null;
  for (const f of fills) {
    if (f.index === fills[i]!.index || !["green", "blue", "amber"].includes(f.band) || !isAllowed(f)) continue;
    const d = Math.abs(f.index - fills[i]!.index);
    const bd = best ? Math.abs(best.index - fills[i]!.index) : Infinity;
    if (d < bd || (d === bd && best && f.index > best.index)) best = f;
  }
  return best;
}
