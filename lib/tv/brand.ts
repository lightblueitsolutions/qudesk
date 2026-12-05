/** Public URL of a location logo in the "brand" bucket (D-0102); null when there is none. */
export function logoUrl(base: string, path: string | null | undefined): string | null {
  if (!base || !path || !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(png|jpg|webp)$/.test(path)) return null;
  return `${base}/storage/v1/object/public/brand/${path}`;
}

/**
 * The side-by-side layout shows two counters at a time (D-0102). With more than two, it
 * pages through them in pairs every PAGE_MS; a page holding a counter that just called
 * is shown first. Pure so it is unit-tested.
 */
export const PAGE_MS = 10_000;

export function pairPages<T>(items: T[]): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += 2) pages.push(items.slice(i, i + 2));
  return pages;
}

export function pageAt(count: number, elapsedMs: number, pinned: number | null): number {
  if (count <= 1) return 0;
  if (pinned !== null && pinned >= 0 && pinned < count) return pinned;
  return Math.floor(Math.max(0, elapsedMs) / PAGE_MS) % count;
}
