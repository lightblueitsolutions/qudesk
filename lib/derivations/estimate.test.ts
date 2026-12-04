import { describe, expect, it } from "vitest";
import { estimateRange } from "./estimate";

describe("estimate range (03 §5.4)", () => {
  it("two ahead at 13 minutes is about 20 to 30 min", () => expect(estimateRange(2, 13)).toEqual({ minutes: 26, low: 20, high: 30 }));
  it("nobody ahead is about 0 to 10 min", () => expect(estimateRange(0, 13)).toEqual({ minutes: 0, low: 0, high: 10 }));
  it("an exact 30 shows 30 to 40", () => expect(estimateRange(3, 10)).toEqual({ minutes: 30, low: 30, high: 40 }));
});
