import { describe, expect, it } from "vitest";
import { PERMISSION_KEYS } from "./catalogue";
import { PERMISSION_GROUPS } from "./groups";
import { PERMISSION_MATRIX, rowKeys } from "./matrix";

describe("permission matrix (D-0140)", () => {
  it("holds every catalogue key exactly once, in the group it belongs to", () => {
    const seen: string[] = [];
    for (const g of PERMISSION_GROUPS) {
      const keys = (PERMISSION_MATRIX[g.id] ?? []).flatMap(rowKeys);
      expect([...keys].sort()).toEqual([...g.keys].sort());
      seen.push(...keys);
    }
    expect(seen.length).toBe(new Set(seen).size);
    expect(new Set(seen)).toEqual(new Set(PERMISSION_KEYS));
    expect(Object.keys(PERMISSION_MATRIX).sort()).toEqual(PERMISSION_GROUPS.map((g) => g.id).sort());
  });
});
