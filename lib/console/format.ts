import { formatPlainDate } from "@/lib/time/clock";

export const day = (d: string | null | undefined) => (d ? formatPlainDate(d, "ddd, DD MMM YYYY").replace(/^\w+, /, "") : "Not set");
export const money = (amount: number | string, currency: string) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency, minimumFractionDigits: Number(amount) % 1 ? 2 : 0, maximumFractionDigits: 2 }).format(Number(amount));

const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => iso(new Date(utc(d).getTime() + n * 86_400_000));
/** The last day of a term of so many months: 31 Jan and one month end on 27 or 28 Feb, never in March. */
export function termEnd(start: string, months: number): string {
  const s = utc(start);
  const last = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + months + 1, 0)).getUTCDate();
  return addDays(iso(new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + months, Math.min(s.getUTCDate(), last)))), -1);
}
/** "12 months", "1 month", or "45 days" when it is no whole number of months. */
export function termLength(start: string, end: string): string {
  const s = utc(start), e = utc(addDays(end, 1));
  const about = (e.getUTCFullYear() - s.getUTCFullYear()) * 12 + e.getUTCMonth() - s.getUTCMonth();
  for (const m of [about - 1, about, about + 1]) if (m > 0 && termEnd(start, m) === end) return `${m} month${m === 1 ? "" : "s"}`;
  const days = Math.round((e.getTime() - s.getTime()) / 86_400_000);
  return `${days} day${days === 1 ? "" : "s"}`;
}

/** What a form sent, only when it is a number of a record or a real day. Anything else is nothing. */
export const uuidOr = (v: string) => (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v) ? v : null);
export const dateOr = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && addDays(v, 0) === v ? v : null);
