import type { BracketInputs } from "@/lib/derivations/bracket-fill";

/** What public.bracket_inputs returns for one shift. */
export interface RawBracketInputs {
  starts_at: string; ends_at: string; is_today: boolean; now: string; walkin_cap: number | null;
  median_minutes: number | null; target_minutes: number; today_median_minutes: number | null; served_today: number;
  late_start_minutes: number; show_up_rate: number; drift: Record<string, number> | null; walkins_history: number[] | null;
  waiting_now: number; booked: { bracket_start: string; count: number }[];
}

/** Database row to the inputs the pure bracket-fill derivation takes. */
export function toBracketInputs(x: RawBracketInputs): BracketInputs {
  return {
    startsAt: x.starts_at, endsAt: x.ends_at, isToday: x.is_today, now: x.now, walkinCap: x.walkin_cap,
    medianMinutes: x.median_minutes, targetMinutes: x.target_minutes, todayMedianMinutes: x.today_median_minutes,
    servedToday: x.served_today, lateStartMinutes: x.late_start_minutes, showUpRate: x.show_up_rate, drift: x.drift,
    walkinsHistory: x.walkins_history, waitingNow: x.waiting_now,
    booked: x.booked.map((b) => ({ bracketStart: b.bracket_start, count: b.count })),
  };
}
