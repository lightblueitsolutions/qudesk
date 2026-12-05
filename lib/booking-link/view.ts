/**
 * What a public booking link may show (03 §4): per provider, the online places left, and
 * per arrival bracket a colour and whether it can be chosen. Never a booked count, a fill
 * percentage or a capacity: the bracket inputs stay on the server (pure, unit-tested).
 */
import { computeBracketFill, quieterSuggestion, type Band, type BracketInputs } from "@/lib/derivations/bracket-fill";

export interface RawLinkShift {
  shift_id: string; provider_id: string; provider_name: string; starts_at: string; ends_at: string;
  places_left: number | null;
  inputs: {
    starts_at: string; ends_at: string; is_today: boolean; now: string; walkin_cap: number | null; median_minutes: number | null;
    target_minutes: number | null; today_median_minutes: number | null; served_today: number; late_start_minutes: number;
    show_up_rate: number; drift: Record<string, number> | null; walkins_history: number[] | null; waiting_now: number;
    booked: { bracket_start: string; count: number }[];
  } | null;
}

export interface PublicBracket { start: string; end: string; band: Band; open: boolean }
export interface PublicShift {
  shiftId: string; providerName: string; startsAt: string; endsAt: string;
  /** Online places left; null when the shift has no online or pre-book cap. */
  placesLeft: number | null;
  brackets: PublicBracket[];
  /** For each red or black bracket, the nearest quieter one that is open. */
  quieter: Record<string, string>;
}

export function toInputs(i: NonNullable<RawLinkShift["inputs"]>): BracketInputs {
  return {
    startsAt: i.starts_at, endsAt: i.ends_at, medianMinutes: i.median_minutes, targetMinutes: i.target_minutes ?? 10,
    todayMedianMinutes: i.today_median_minutes, servedToday: i.served_today, lateStartMinutes: i.late_start_minutes,
    showUpRate: i.show_up_rate, drift: i.drift, walkinsHistory: i.walkins_history, walkinCap: i.walkin_cap,
    booked: (i.booked ?? []).map((b) => ({ bracketStart: b.bracket_start, count: b.count })),
    isToday: i.is_today, now: i.now, waitingNow: i.waiting_now,
  };
}

export function toPublicShift(raw: RawLinkShift, nowMs: number, bufferMinutes: number): PublicShift {
  const fills = raw.inputs ? computeBracketFill(toInputs(raw.inputs)) : [];
  const earliest = nowMs + bufferMinutes * 60_000;
  const full = raw.places_left === 0;
  const open = (start: string) => !full && Date.parse(start) >= earliest;
  const brackets = fills.map((f) => ({ start: f.start, end: f.end, band: f.band, open: open(f.start) }));
  const quieter: Record<string, string> = {};
  for (const f of fills) {
    if (f.band !== "red" && f.band !== "black") continue;
    const q = quieterSuggestion(fills, f.start, (b) => open(b.start));
    if (q) quieter[f.start] = q.start;
  }
  return { shiftId: raw.shift_id, providerName: raw.provider_name, startsAt: raw.starts_at, endsAt: raw.ends_at, placesLeft: raw.places_left, brackets, quieter };
}
