/**
 * The times on the pickup slip (03 §13, D-0400): received, ready, and the time between those
 * two. The visitor reads all three, so the third is counted from the two minutes above it, not
 * from the stage stopwatch, which stays at zero for a job that skipped the timed stage.
 */
export interface SlipTimes { opened_at: string; ready_at: string | null; shows_durations: boolean }

const minute = (iso: string) => Math.floor(Date.parse(iso) / 60_000);

/** `shows`: the lines that this pipeline prints (lib/print/slip-fields.ts). */
export function slipTimes(d: SlipTimes, time: (iso: string) => string, shows: { received: boolean; ready: boolean }): string[] {
  const lines = shows.received ? [`Received ${time(d.opened_at)}`] : [];
  if (!d.ready_at) return lines;
  if (shows.ready) lines.push(`Ready ${time(d.ready_at)}`);
  if (d.shows_durations) lines.push(`Took ${span(Math.max(0, minute(d.ready_at) - minute(d.opened_at)))}`);
  return lines;
}

function span(minutes: number): string {
  if (minutes < 1) return "under 1 min";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} h` : null, m ? `${m} min` : null].filter(Boolean).join(" ");
}
