import { formatPlainDate, MONTHS, type DateFormat } from "./clock";

/** A date somebody typed, as YYYY-MM-DD; null when it is none. Day and month are read in the order of the style. */
export function parseDate(text: string, format: DateFormat): string | null {
  const parts = text.trim().replace(/^[a-z]{3,9},\s*/i, "").split(/[\s/.,-]+/).filter(Boolean);
  if (parts.length !== 3) return null;
  const order = /^\d{4}$/.test(parts[0]!) ? "YMD" : format.startsWith("MM") && /^\d+$/.test(parts[0]!) && /^\d+$/.test(parts[1]!) ? "MDY"
    // "26-12-07" in a style that begins with the year: read the other way round it would be another day without a word.
    : format.startsWith("YYYY") && parts.every((x) => /^\d{1,2}$/.test(x)) ? "YMD" : "DMY";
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
