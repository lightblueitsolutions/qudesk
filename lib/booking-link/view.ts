/**
 * What a public booking link may show (03 §4): per shift, the online places left and one
 * colour for how busy it is expected to be. Never a booked count, a fill percentage or a
 * capacity: those stay on the server (pure, unit-tested).
 */
import { computeBracketFill, type Band } from "@/lib/derivations/bracket-fill";
import { blockFill } from "@/lib/derivations/shift-block";
import { toBracketInputs, type RawBracketInputs } from "@/lib/booking/bracket-inputs";

export interface RawLinkShift {
  shift_id: string; provider_id: string; provider_name: string; starts_at: string; ends_at: string;
  places_left: number | null; too_late: boolean; inputs: RawBracketInputs | null;
}

export interface PublicShift {
  shiftId: string; providerName: string; startsAt: string; endsAt: string;
  /** Online places left; null when the shift has no online or pre-book cap. */
  placesLeft: number | null;
  tooLate: boolean; open: boolean; band: Band | null;
}

export function toPublicShift(raw: RawLinkShift): PublicShift {
  const block = raw.inputs ? blockFill(computeBracketFill(toBracketInputs(raw.inputs))) : null;
  return {
    shiftId: raw.shift_id, providerName: raw.provider_name, startsAt: raw.starts_at, endsAt: raw.ends_at, placesLeft: raw.places_left,
    tooLate: raw.too_late, open: !raw.too_late && raw.places_left !== 0, band: block?.band ?? null,
  };
}

const RANK: Record<Band, number> = { green: 0, blue: 1, amber: 2, red: 3, black: 4 };

/** When the chosen shift is expected to be full or nearly so: the quietest other open one that day, else the nearest in time. */
export function quieterShift(shifts: PublicShift[], chosen: PublicShift): PublicShift | null {
  if (!chosen.band || RANK[chosen.band] < RANK.red) return null;
  const apart = (s: PublicShift) => Math.abs(Date.parse(s.startsAt) - Date.parse(chosen.startsAt));
  return shifts.filter((s) => s.shiftId !== chosen.shiftId && s.open && s.band && RANK[s.band] <= RANK.amber)
    .sort((a, b) => RANK[a.band!] - RANK[b.band!] || apart(a) - apart(b))[0] ?? null;
}
