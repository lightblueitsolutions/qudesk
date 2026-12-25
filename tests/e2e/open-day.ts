/**
 * The demo's shifts run 09:00 to 13:00 IST, Monday to Saturday. The browser tests need a
 * shift open at whatever hour CI runs (D-0104), and "today" must stay the same day until
 * the run ends. A business day starts at 04:00 by default, so a run just before 04:00 had
 * no open shift. In the small hours the demo's day therefore starts at midnight: every
 * run then has at least four hours of its business day left.
 */
const DEFAULT_HOUR = 4;

export function demoDayStartHour(now: Date, timeZone = "Asia/Kolkata"): number {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(now));
  return hour < DEFAULT_HOUR ? 0 : DEFAULT_HOUR;
}

/**
 * `win`: one row per demo location with the shift the tests need, for the moment $1. From
 * an hour ago (or the day's start) to four hours ahead (or just before the day ends).
 */
export const OPEN_SHIFT = `
  with loc as (
    select l.id, l.entity_id, private.business_date(l.id, $1) d, private.location_tz(l.id) tz, l.day_start_hour h
    from public.locations l join public.entities e on e.id = l.entity_id where e.slug = 'demo'),
  win as (
    select loc.*, greatest($1::timestamptz - interval '1 hour', (d::timestamp + make_interval(hours => h)) at time zone tz) s,
           least($1::timestamptz + interval '4 hours', ((d + 1)::timestamp + make_interval(hours => h)) at time zone tz - interval '5 minutes') e
    from loc)`;
