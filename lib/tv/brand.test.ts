import { describe, expect, it } from "vitest";
import { logoUrl, pageAt, pairPages, PAGE_MS } from "./brand";

const id = "0b9c3f0e-6c1e-4a57-9f0e-1d2a3b4c5d6e";

describe("logoUrl", () => {
  it("builds the public brand bucket URL for a valid path only", () => {
    expect(logoUrl("https://x.supabase.co", `${id}/${id}.png`)).toBe(`https://x.supabase.co/storage/v1/object/public/brand/${id}/${id}.png`);
    expect(logoUrl("https://x.supabase.co", null)).toBeNull();
    expect(logoUrl("https://x.supabase.co", "../secret.png")).toBeNull();
    expect(logoUrl("https://x.supabase.co", `${id}/${id}.svg`)).toBeNull();
    expect(logoUrl("", `${id}/${id}.png`)).toBeNull();
  });
});

describe("pairPages and pageAt", () => {
  it("splits counters into pairs in order", () => {
    expect(pairPages([1, 2, 3, 4, 5])).toEqual([[1, 2], [3, 4], [5]]);
    expect(pairPages([1, 2])).toEqual([[1, 2]]);
    expect(pairPages([])).toEqual([]);
  });
  it("rotates every page interval and holds a pinned page", () => {
    expect(pageAt(1, 99 * PAGE_MS, null)).toBe(0);
    expect(pageAt(3, 0, null)).toBe(0);
    expect(pageAt(3, PAGE_MS + 1, null)).toBe(1);
    expect(pageAt(3, 3 * PAGE_MS, null)).toBe(0);
    expect(pageAt(3, PAGE_MS, 2)).toBe(2);
    expect(pageAt(3, PAGE_MS, 7)).toBe(1);
  });
});
