import { describe, expect, it } from "vitest";
import { computeBracketFill, type BracketInputs } from "./bracket-fill";
import { blockFill } from "./shift-block";

// Leena, 9:00 to 10:30 IST, median 15 minutes: capacity 2 per bracket, 6 for the block.
const base: BracketInputs = {
  startsAt: "2031-01-06T03:30:00Z", endsAt: "2031-01-06T05:00:00Z",
  medianMinutes: 15, targetMinutes: 10, lateStartMinutes: 0, showUpRate: 1, drift: null,
  walkinsHistory: [2, 0, 0], walkinCap: null,
  booked: [{ bracketStart: "2031-01-06T03:30:00Z", count: 2 }],
};

describe("booking by shift block", () => {
  it("sums the block's fill", () => {
    const b = blockFill(computeBracketFill(base))!;
    expect(b.capacity).toBe(6);
    expect(b.load).toBe(4);
    expect(b.percent).toBe(67);
    expect(b.band).toBe("amber");
    expect(blockFill([])).toBeNull();
  });
});
