/**
 * Reads a whole list (D-0328). The database hands out at most 1,000 rows at a time, whatever limit a query asks for, and does
 * not say that it stopped. `page` is asked for the next 1,000 until there are no more; give it a fixed order, or rows could
 * be read twice or never. When a later part can't be read there is an error, never a list that is quietly too short.
 */
export const ROWS_AT_ONCE = 1000;

export async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error?: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += ROWS_AT_ONCE) {
    const { data, error } = await page(from, from + ROWS_AT_ONCE - 1);
    if (error && from > 0) throw new Error("A list could not be read to its end.");
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < ROWS_AT_ONCE) return out;
  }
}
