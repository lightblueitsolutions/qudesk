/** A list on a page that shows only the first ones: what to show, and whether there are others (D-0328). */
export function firstOf<T>(all: readonly T[], n: number): { rows: T[]; more: boolean } {
  return { rows: all.slice(0, n), more: all.length > n };
}
