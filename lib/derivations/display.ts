import { formatDayMonth, formatTimeOf, zonedParts, type TimeFormat, type DateFormat } from "@/lib/time/clock";

/** A TV is online while its last heartbeat (every 30 s) is under 90 s old. */
export const ONLINE_SECONDS = 90;

export interface HealthInput { paired: boolean; last_heartbeat_at: string | null; paired_at: string | null }
export interface Health { tone: "ok" | "warn" | "bad" | "neutral"; text: string; online: boolean }

const dayKey = (d: Date, tz: string) => { const p = zonedParts(d, tz); return `${p.year}-${p.month}-${p.day}`; };

/**
 * The screen health chip (03 §12): "TV online", "TV offline 12 min", or "TV last online
 * yesterday 9:14 PM". `word` is the tenant's singular word for a display.
 */
export function displayHealth(d: HealthInput, now: number, tz: string, fmt: TimeFormat, dates: DateFormat, word: string): Health {
  if (!d.paired) return { tone: "neutral", text: `${word} not paired`, online: false };
  if (!d.last_heartbeat_at) return { tone: "warn", text: `${word} not seen yet`, online: false };
  const last = new Date(d.last_heartbeat_at);
  const secs = Math.max(0, Math.floor((now - last.getTime()) / 1000));
  if (secs < ONLINE_SECONDS) return { tone: "ok", text: `${word} online`, online: true };
  const today = dayKey(new Date(now), tz);
  if (dayKey(last, tz) === today) {
    const mins = Math.max(1, Math.floor(secs / 60));
    const text = mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`;
    return { tone: mins >= 5 ? "bad" : "warn", text: `${word} offline ${text}`, online: false };
  }
  const yesterday = dayKey(new Date(now - 86_400_000), tz) === dayKey(last, tz);
  const when = yesterday ? "yesterday" : formatDayMonth(dayKey(last, tz), dates);
  return { tone: "bad", text: `${word} last online ${when} ${formatTimeOf(last, tz, fmt)}`, online: false };
}
