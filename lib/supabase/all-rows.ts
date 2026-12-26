import { isTrouble, Unreachable } from "@/lib/server/trouble";

/**
 * Reads a whole list (D-0328). The database hands out at most 1,000 rows at a time, whatever limit a query asks for, and does
 * not say that it stopped. `page` is asked for the next 1,000 until there are no more; give it a fixed order, or rows could
 * be read twice or never. When a part can't be read there is an error, never a list that is quietly too short: an empty list would
 * read as "nobody" or "no bookings". Only a table that the reader may not see at all is an empty list.
 */
export const ROWS_AT_ONCE = 1000;

interface Answer { data: unknown; error?: { code?: string; message?: string } | null; status?: number }

/** Why a list can't be shown. When the database can't be reached the page says so and opens again by itself (D-0288). */
export const unread = (error: Answer["error"], status?: number) => (isTrouble(error, status) ? new Unreachable() : new Error("A list could not be read to its end."));

export async function allRows<T>(page: (from: number, to: number) => PromiseLike<Answer>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += ROWS_AT_ONCE) {
    const { data, error, status } = await page(from, from + ROWS_AT_ONCE - 1);
    if (error && error.code !== "42501") throw unread(error, status);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < ROWS_AT_ONCE) return out;
  }
}

/** Ids travel in the address of the request, and an address has a limit. */
const IDS_AT_ONCE = 100;

/** `allRows` for the records that belong to these ids. The order holds inside each part only: sort the result where it matters. */
export async function allRowsOf<T>(ids: string[], page: (part: string[], from: number, to: number) => PromiseLike<Answer>): Promise<T[]> {
  const parts = Array.from({ length: Math.ceil(ids.length / IDS_AT_ONCE) }, (_, i) => ids.slice(i * IDS_AT_ONCE, (i + 1) * IDS_AT_ONCE));
  return (await Promise.all(parts.map((part) => allRows<T>((from, to) => page(part, from, to))))).flat();
}
