/** The month a financial year starts (v8.1 §2.3, D-0467). A company's own choice wins; else the usual month of its country. */
const USUAL: Record<string, number> = {
  IN: 4, GB: 4, JP: 4, SG: 4, HK: 4, NZ: 4, MM: 4, BT: 7, NP: 7, PK: 7, BD: 7, AU: 7, EG: 7, KE: 7, TZ: 7, UG: 7, ZA: 3,
};
export const usualYearStart = (country: string) => USUAL[country] ?? 1;
export const yearStartOf = (o: { financialYearStart: number | null; country: string }) => o.financialYearStart ?? usualYearStart(o.country);

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** First and last day of the financial year `today` (YYYY-MM-DD) falls in, or of one before it. The running year ends today. */
export function financialYear(today: string, start: number, yearsBack = 0): { from: string; to: string } {
  const [y, m] = today.split("-").map(Number) as [number, number];
  const first = (m >= start ? y : y - 1) - yearsBack;
  const day = (year: number, month: number, d: number) => new Date(Date.UTC(year, month - 1, d)).toISOString().slice(0, 10);
  return { from: day(first, start, 1), to: yearsBack ? day(first + 1, start, 0) : today };
}
