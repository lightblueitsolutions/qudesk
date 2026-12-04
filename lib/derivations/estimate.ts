/**
 * The wait estimate as a range (03 §5.4): people ahead × the provider's median, shown as
 * "about 20 to 30 min" (rounded down and up to the nearest 10). Pure; the database's
 * `private.estimate_range` follows the same rule and is tested against the same cases.
 */
export function estimateRange(ahead: number, medianMinutes: number): { minutes: number; low: number; high: number } {
  const minutes = Math.round(ahead * medianMinutes);
  const low = Math.floor(minutes / 10) * 10;
  return { minutes, low, high: low + 10 };
}
