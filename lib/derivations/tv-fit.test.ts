import { describe, expect, it } from "vitest";
import { callSize, stageSize } from "./tv-fit";

const n = (count: number, from = 101) => Array.from({ length: count }, (_, i) => String(from + i));

describe("token numbers on a TV", () => {
  it("gives a few numbers the full size", () => {
    expect(stageSize({ tokens: n(3), stages: 3, boards: 1, line: true, most: 7 })).toBe(7);
    expect(callSize(["101"])).toBe(15);
  });
  it("makes twelve ready numbers small enough to stand whole", () => {
    const size = stageSize({ tokens: n(12), stages: 3, boards: 1, line: true, most: 7 });
    expect(size).toBeLessThan(7);
    expect(size).toBeGreaterThanOrEqual(4);
  });
  it("shrinks with more stages, more pipelines and longer numbers, and never to nothing", () => {
    const base = { tokens: n(8), stages: 3, boards: 1, line: true, most: 5 };
    const size = stageSize(base);
    expect(stageSize({ ...base, stages: 5 })).toBeLessThanOrEqual(size);
    expect(stageSize({ ...base, boards: 2 })).toBeLessThan(size);
    expect(stageSize({ ...base, tokens: n(8).map((x) => `DR-${x}`) })).toBeLessThan(size);
    expect(stageSize({ ...base, tokens: n(12), stages: 6, boards: 4 })).toBeGreaterThanOrEqual(1.5);
  });
  it("keeps three calls with a letter and a dash on one line each", () => {
    const size = callSize(["DR-12", "B-07", "C-31"]);
    expect(size * 5 * 0.66).toBeLessThanOrEqual(95.2 / 3);
  });
});
