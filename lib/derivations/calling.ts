/**
 * Calling and hall derivations (03 §6 to §8). Pure functions, unit-tested with fixed inputs;
 * the screens use them to pick the big button, colour the stats strip and raise prompts.
 * None of them blocks an action: they only advise (non-negotiable 10).
 */
import { bandFor, type Band } from "./bracket-fill";

export const GRACE_MINUTES = 3;
export const PROMPT_REPEAT_MINUTES = 15;
export const PRESSURE_SHARE = 0.5;

export type EntryState = "waiting" | "called" | "in_service" | "served" | "moved_back" | "missed" | "transferred_out" | "left" | "undone";
export type BigAction = "call_next" | "call_again" | "move_back" | "finish_and_call" | "finish";

export interface CurrentEntry {
  state: EntryState;
  recall_count: number;
  last_called_at: string | null;
}

/** The state of an entry as seen at `now`: a call older than the grace window is in service. */
export function effectiveState(e: CurrentEntry, now: number): EntryState {
  if (e.state === "called" && e.last_called_at && now - new Date(e.last_called_at).getTime() >= GRACE_MINUTES * 60_000) return "in_service";
  return e.state;
}

/** Seconds left in the grace window, or 0. */
export function graceLeft(e: CurrentEntry | null, now: number): number {
  if (!e || e.state !== "called" || !e.last_called_at) return 0;
  return Math.max(0, Math.ceil((new Date(e.last_called_at).getTime() + GRACE_MINUTES * 60_000 - now) / 1000));
}

/**
 * The one big button (03 §6): Call next with nobody at the counter; Call again inside the grace
 * window; Move back and call next once the recalls are used up; Finish while somebody is being
 * served, and call the next one with the same press when others wait.
 */
export function bigAction(current: CurrentEntry | null, recallLimit: number, now: number, waiting: number): BigAction {
  if (!current) return "call_next";
  if (effectiveState(current, now) !== "called") return waiting > 0 ? "finish_and_call" : "finish";
  return current.recall_count >= recallLimit ? "move_back" : "call_again";
}

export type StatColour = "good" | "warn" | "bad" | "none";

/** Green at or under target, amber up to 25% over, red beyond (03 §6 stats strip). */
export function statColour(minutes: number | null | undefined, target: number | null | undefined): StatColour {
  if (minutes == null || target == null || target <= 0) return "none";
  if (minutes <= target) return "good";
  if (minutes <= target * 1.25) return "warn";
  return "bad";
}

export interface ProviderLoad {
  id: string;
  name: string;
  waiting: number;
  /** Median service minutes (today's after 5 served, else 30-day, else target). */
  median: number;
  /** Shift end plus the overrun limit, as ISO; only for the overrun prompt. */
  limitAt?: string;
}

export const projectedWait = (p: Pick<ProviderLoad, "waiting" | "median">) => p.waiting * p.median;

/**
 * "Up to" for the wait-gap prompt (03 §7.2): the largest number moved from the back of the
 * sender's queue that keeps the receiver's projected wait at or below the sender's.
 */
export function offerUpTo(from: Pick<ProviderLoad, "waiting" | "median">, to: Pick<ProviderLoad, "waiting" | "median">): number {
  let k = 0;
  while (k < from.waiting && (to.waiting + k + 1) * to.median <= (from.waiting - k - 1) * from.median) k++;
  return k;
}

export interface Prompt {
  kind: "wait_gap" | "overrun";
  from: ProviderLoad;
  to: ProviderLoad;
  fromMinutes: number;
  toMinutes: number;
  offer: number;
  /** Overrun only: minutes past the limit at the current pace. */
  overBy?: number;
}

/**
 * The wait-gap prompt for one hall: the longest projected wait against the shortest, when
 * the gap is at least `gapMinutes` and at least one visitor can usefully move.
 */
export function waitGapPrompt(providers: ProviderLoad[], gapMinutes: number): Prompt | null {
  if (providers.length < 2) return null;
  const sorted = [...providers].sort((a, b) => projectedWait(b) - projectedWait(a));
  const from = sorted[0];
  const to = sorted[sorted.length - 1];
  if (!from || !to) return null;
  const gap = projectedWait(from) - projectedWait(to);
  if (gap < gapMinutes) return null;
  const offer = offerUpTo(from, to);
  if (offer < 1) return null;
  return { kind: "wait_gap", from, to, fromMinutes: Math.round(projectedWait(from)), toMinutes: Math.round(projectedWait(to)), offer };
}

/** Minutes past the limit at which a provider finishes at the current pace (0 when within it). */
export function overrunMinutes(p: ProviderLoad, now: number): number {
  if (!p.limitAt) return 0;
  const finish = now + projectedWait(p) * 60_000;
  return Math.max(0, Math.round((finish - new Date(p.limitAt).getTime()) / 60_000));
}

/**
 * The overrun prompt (03 §7.3): fires for the provider most past their limit when another
 * provider in the hall can take visitors within their own limit. The offer is the smallest
 * number that brings the sender within the limit, capped by the room the receiver has.
 */
export function overrunPrompt(providers: ProviderLoad[], now: number): Prompt | null {
  const over = providers.map((p) => ({ p, by: overrunMinutes(p, now) })).filter((x) => x.by > 0).sort((a, b) => b.by - a.by)[0];
  if (!over) return null;
  const from = over.p;
  let best: { to: ProviderLoad; room: number } | null = null;
  for (const to of providers) {
    if (to.id === from.id || !to.limitAt || to.median <= 0) continue;
    const spare = (new Date(to.limitAt).getTime() - now) / 60_000 - projectedWait(to);
    const room = Math.max(0, Math.floor(spare / to.median));
    if (room > 0 && (!best || room > best.room)) best = { to, room };
  }
  if (!best) return null;
  const needed = from.median > 0 ? Math.ceil(over.by / from.median) : from.waiting;
  const offer = Math.min(needed, best.room, from.waiting);
  if (offer < 1) return null;
  return {
    kind: "overrun", from, to: best.to, fromMinutes: Math.round(projectedWait(from)), toMinutes: Math.round(projectedWait(best.to)),
    offer, overBy: over.by,
  };
}

/** A prompt shows once, then again only if still true 15 minutes after it was last shown. */
export function mayShowAgain(lastShownAt: string | null | undefined, now: number): boolean {
  if (!lastShownAt) return true;
  return now - new Date(lastShownAt).getTime() >= PROMPT_REPEAT_MINUTES * 60_000;
}

/** Occupancy: headcount ÷ seats, with the fixed colour bands (03 §8). */
export function occupancy(occupied: number, seats: number | null | undefined): { share: number; band: Band } {
  const share = seats && seats > 0 ? occupied / seats : 0;
  return { share, band: bandFor(share) };
}

/**
 * The pressure alert (03 §8): the hall is red or black and this provider holds more than
 * half its waiting tokens; at most once per 15 minutes.
 */
export function pressureAlert(input: { occupied: number; seats: number | null; hallWaiting: number; mine: number; lastShownAt?: string | null }, now: number): boolean {
  const { band } = occupancy(input.occupied, input.seats);
  if (band !== "red" && band !== "black") return false;
  if (input.hallWaiting <= 0 || input.mine / input.hallWaiting <= PRESSURE_SHARE) return false;
  return mayShowAgain(input.lastShownAt, now);
}

/** Back-of-queue candidates for a prompt: the last `n` waiting entries, last first. */
export function backOfQueue<T>(waiting: T[], n: number): T[] {
  return waiting.slice(Math.max(0, waiting.length - n)).reverse();
}

/** Stopwatch text (ux-spec 6.19): mm:ss under an hour, h:mm:ss from one hour. */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${String(m).padStart(2, "0")}:${ss}`;
}

/** The median a projection uses: today's once 5 are served, else the usual one (30-day or target). */
export function medianForProjection(s: { median_today: number | null; served_today: number; median_used: number | null; target: number | null }): number {
  if (s.served_today >= 5 && s.median_today != null) return s.median_today;
  return s.median_used ?? s.target ?? 10;
}
