import { describe, expect, it } from "vitest";
import { firstOf } from "./shown";

describe("the first ones of a list", () => {
  it("says there are more only when there are", () => {
    expect(firstOf([1, 2, 3], 3)).toEqual({ rows: [1, 2, 3], more: false });
    expect(firstOf([1, 2, 3, 4], 3)).toEqual({ rows: [1, 2, 3], more: true });
    expect(firstOf([], 3)).toEqual({ rows: [], more: false });
  });
});
