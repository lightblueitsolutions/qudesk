/**
 * Booking by shift block (owner change 2026-12-06, D-0118): the desk picks a provider's
 * shift (a block of a few hours), not a 30-minute arrival time. The engine still stores
 * a bracket start on each booking; it is chosen here, never by the desk.
 */
import { bandFor, type BracketFill } from "./bracket-fill";

/**
 * Bracket starts the booking may use, earliest first: every bracket of the shift, and
 * for a same-day booking only those at least `bufferMinutes` after now (03 §2 same-day
 * buffer). The desk tries them in order; the server has the last word on the buffer.
 */
export function blockBracketCandidates(fills: BracketFill[], opts: { isToday: boolean; now: string; bufferMinutes: number }): string[] {
  const earliest = Date.parse(opts.now) + opts.bufferMinutes * 60_000;
  return fills.filter((f) => !opts.isToday || Date.parse(f.start) >= earliest).map((f) => f.start);
}

export interface BlockFill { load: number; capacity: number; fill: number; percent: number; band: BracketFill["band"] }

/** How full the rest of the block is expected to be: summed load over summed capacity. Advisory only. */
export function blockFill(fills: BracketFill[]): BlockFill | null {
  if (!fills.length) return null;
  const capacity = fills.reduce((a, f) => a + f.capacity, 0);
  const load = fills.reduce((a, f) => a + f.expectedBooked + f.walkins, 0) + (fills[0]?.carryIn ?? 0);
  const fill = capacity === 0 ? (load > 0 ? Infinity : 1) : load / capacity;
  return { load, capacity, fill, percent: Number.isFinite(fill) ? Math.round(fill * 100) : 999, band: capacity === 0 ? "black" : bandFor(fill) };
}
