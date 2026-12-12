/**
 * Booking link expiry dates for Settings (D-0196). A link closes at the start of the day after
 * its expiry date, in the {location}'s zone, so one second before `expires_at` is that date.
 */
const dayIn = (ms: number, tz: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));

export const plusDays = (day: string, n: number) => {
  const x = new Date(`${day}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

export interface LinkExpiry { expired: boolean; expiresOn: string; shown: string }

export function linkExpiry(expiresAt: string, tz: string, nowMs: number): LinkExpiry {
  const end = new Date(expiresAt).getTime();
  return {
    expired: end <= nowMs,
    expiresOn: dayIn(end - 1000, tz),
    shown: new Intl.DateTimeFormat("en-IN", { timeZone: tz, day: "numeric", month: "short", year: "numeric" }).format(new Date(end - 1000)),
  };
}

/** Today in the zone, and the earliest and latest expiry dates the form allows. */
export function expiryBounds(tz: string, nowMs: number) {
  const today = dayIn(nowMs, tz);
  return { today, min: plusDays(today, 1), max: plusDays(today, 730), aYear: plusDays(today, 365) };
}
