/**
 * Clock and date formatting in a location's time zone (spec 07 §3.5, ux-spec §4.6).
 * Pure: never reads the device's zone. Used by the top-bar clock on the server (first
 * paint) and in the browser (ticks), so both render the same string.
 */

export type TimeFormat = "12h" | "24h";
export const DATE_FORMATS = ["ddd, DD MMM YYYY", "DD/MM/YY", "MM/DD/YY", "DD-MM-YYYY", "YYYY-MM-DD", "DD/MM/YYYY"] as const;
/** The date style of a {location}. Every signed-in page and print follows it (D-0330). */
export type DateFormat = (typeof DATE_FORMATS)[number];
/**
 * The month as a word: for readers who do not know the {location}'s setting, and could take 07/12 for 12 July. The online
 * booking page and messages to visitors.
 */
export const WRITTEN: DateFormat = "ddd, DD MMM YYYY";

export interface ClockSettings {
  show: boolean;
  timeFormat: TimeFormat;
  seconds: boolean;
  showDate: boolean;
  dateFormat: DateFormat;
  timeZone: string;
}

export const DEFAULT_CLOCK: ClockSettings = {
  show: true,
  timeFormat: "12h",
  seconds: true,
  // ux-spec §0.2 overrides 05 §2: the date is shown by default (decision-log D-0003).
  showDate: true,
  dateFormat: "ddd, DD MMM YYYY",
  timeZone: "Asia/Kolkata",
};

interface Parts {
  weekday: string; day: string; month: string; monthShort: string; year: string;
  hour24: string; hour12: string; minute: string; second: string; period: "AM" | "PM";
}

const partCache = new Map<string, Intl.DateTimeFormat>();
function fmt(timeZone: string): Intl.DateTimeFormat {
  let f = partCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", {
      timeZone, weekday: "short", day: "2-digit", month: "2-digit", year: "numeric",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    });
    partCache.set(timeZone, f);
  }
  return f;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function zonedParts(date: Date, timeZone: string): Parts {
  const map: Record<string, string> = {};
  for (const p of fmt(timeZone).formatToParts(date)) map[p.type] = p.value;
  const h = Number(map.hour) % 24;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const month = map.month!;
  return {
    weekday: map.weekday!, day: map.day!, month, monthShort: MONTHS[Number(month) - 1]!, year: map.year!,
    hour24: String(h).padStart(2, "0"), hour12: String(h12).padStart(2, "0"),
    minute: map.minute!, second: map.second!, period: h < 12 ? "AM" : "PM",
  };
}

/**
 * The business day (YYYY-MM-DD) of a location now: it begins at the location's own day-start
 * hour (D-0310). The database works it out the same way in `private.business_date`.
 */
export function businessDate(date: Date, timeZone: string, dayStartHour: number): string {
  const p = zonedParts(date, timeZone);
  const d = new Date(`${p.year}-${p.month}-${p.day}T00:00:00Z`);
  if (Number(p.hour24) < dayStartHour) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function formatDate(p: Parts, format: DateFormat): string {
  switch (format) {
    case "ddd, DD MMM YYYY": return `${p.weekday}, ${p.day} ${p.monthShort} ${p.year}`;
    case "DD/MM/YY": return `${p.day}/${p.month}/${p.year.slice(2)}`;
    case "MM/DD/YY": return `${p.month}/${p.day}/${p.year.slice(2)}`;
    case "DD-MM-YYYY": return `${p.day}-${p.month}-${p.year}`;
    case "YYYY-MM-DD": return `${p.year}-${p.month}-${p.day}`;
    case "DD/MM/YYYY": return `${p.day}/${p.month}/${p.year}`;
  }
}

/** Short zone name ("IST", "GST") for the clock suffix when the device zone differs. */
export function zoneAbbreviation(date: Date, timeZone: string): string {
  const name = new Intl.DateTimeFormat("en-IN", { timeZone, timeZoneName: "short" })
    .formatToParts(date).find((p) => p.type === "timeZoneName")?.value ?? timeZone;
  return name;
}

export interface ClockReading { date: string; time: string; period: string | null }

export function readClock(date: Date, s: Pick<ClockSettings, "timeFormat" | "seconds" | "dateFormat" | "timeZone">): ClockReading {
  const p = zonedParts(date, s.timeZone);
  const hh = s.timeFormat === "12h" ? p.hour12 : p.hour24;
  const time = s.seconds ? `${hh}:${p.minute}:${p.second}` : `${hh}:${p.minute}`;
  return { date: formatDate(p, s.dateFormat), time, period: s.timeFormat === "12h" ? p.period : null };
}

/** True when an IANA zone name is valid in this runtime. */
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** "9:00 AM" or "09:00" for an instant, in a location's zone. */
export function formatTimeOf(iso: string | Date, timeZone: string, timeFormat: TimeFormat): string {
  const p = zonedParts(typeof iso === "string" ? new Date(iso) : iso, timeZone);
  return timeFormat === "24h" ? `${p.hour24}:${p.minute}` : `${Number(p.hour12)}:${p.minute} ${p.period}`;
}

/** A plain calendar date (YYYY-MM-DD: a business day, a report's period) in the {location}'s date style. */
export function formatPlainDate(date: string, format: DateFormat): string {
  return formatDate(plainParts(date), format);
}
const plainParts = (date: string) => zonedParts(new Date(`${date.slice(0, 10)}T12:00:00Z`), "UTC");

/** Day and month in the same style, for where the year is clear: "07 Dec", "07/12", "12/07". */
export function formatDayMonth(date: string, format: DateFormat): string {
  return dayMonth(plainParts(date), format);
}
function dayMonth(p: Parts, format: DateFormat): string {
  if (format === WRITTEN) return `${p.day} ${p.monthShort}`;
  const sep = format.includes("/") ? "/" : "-";
  return format.startsWith("DD") ? `${p.day}${sep}${p.month}` : `${p.month}${sep}${p.day}`;
}
const withWeekday = (p: Parts, format: DateFormat, withYear: boolean) =>
  format === WRITTEN && withYear ? formatDate(p, format) : `${p.weekday}, ${withYear ? formatDate(p, format) : dayMonth(p, format)}`;

/** "Mon, 07 Dec" for a business date (YYYY-MM-DD), independent of any zone. */
export function formatBusinessDate(date: string, format: DateFormat, withYear = false): string {
  return withWeekday(plainParts(date), format, withYear);
}

/**
 * "Sat, 13 Mar": the calendar day of an instant in a location's zone. Whoever reads a time needs
 * this one: 12:30 AM of Friday's business day is on Saturday (D-0310).
 */
export function formatDayOf(iso: string, timeZone: string, format: DateFormat, withYear = false): string {
  return withWeekday(zonedParts(new Date(iso), timeZone), format, withYear);
}

type Styles = Pick<ClockSettings, "timeZone" | "timeFormat" | "dateFormat">;

/** The calendar date of an instant, in the {location}'s zone and style. */
export function formatDateOf(iso: string, c: Pick<Styles, "timeZone" | "dateFormat">): string {
  return formatDate(zonedParts(new Date(iso), c.timeZone), c.dateFormat);
}

/** Date and time of an instant, in the {location}'s zone and styles. */
export function formatWhen(iso: string, c: Styles, seconds = false): string {
  const p = zonedParts(new Date(iso), c.timeZone);
  const time = formatTimeOf(iso, c.timeZone, c.timeFormat);
  return `${formatDate(p, c.dateFormat)}, ${seconds ? time.replace(/:\d\d/, (m) => `${m}:${p.second}`) : time}`;
}

/** A date somebody typed, as YYYY-MM-DD; null when it is none. Day and month are read in the order of the style. */
export function parseDate(text: string, format: DateFormat): string | null {
  const parts = text.trim().replace(/^[a-z]{3,9},\s*/i, "").split(/[\s/.,-]+/).filter(Boolean);
  if (parts.length !== 3) return null;
  const order = /^\d{4}$/.test(parts[0]!) ? "YMD" : format.startsWith("MM") && /^\d+$/.test(parts[0]!) && /^\d+$/.test(parts[1]!) ? "MDY" : "DMY";
  const [d, m, y] = ["D", "M", "Y"].map((k) => parts[order.indexOf(k)]!) as [string, string, string];
  const month = /^\d{1,2}$/.test(m) ? Number(m) : /^[a-z]{3,9}$/i.test(m) ? MONTHS.findIndex((x) => x.toLowerCase() === m.slice(0, 3).toLowerCase()) + 1 : 0;
  if (!month || !/^\d{1,2}$/.test(d) || !/^(\d{2}|\d{4})$/.test(y)) return null;
  const iso = `${y.length === 2 ? `20${y}` : y}-${String(month).padStart(2, "0")}-${d.padStart(2, "0")}`;
  const back = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(back.getTime()) && back.toISOString().slice(0, 10) === iso ? iso : null;
}

/** What is wrong with a typed date, in words; null when nothing is. An empty box is not wrong here. */
export function dateProblem(text: string, o: { format: DateFormat; min?: string; max?: string }): string | null {
  if (!text.trim()) return null;
  const d = parseDate(text, o.format);
  if (!d) return `Write the date like ${formatPlainDate("2026-12-31", o.format)}.`;
  if (o.min && d < o.min) return `Choose ${formatPlainDate(o.min, o.format)} or later.`;
  if (o.max && d > o.max) return `Choose ${formatPlainDate(o.max, o.format)} or earlier.`;
  return null;
}
