import { describe, expect, it } from "vitest";
import { PERMISSION_KEYS } from "./catalogue";
import { PERMISSION_GROUPS } from "./groups";
import { PERMISSION_MATRIX, REPORTS_GROUP, rowKeys } from "./matrix";
import { REPORT_GROUPS, REPORT_ORDER, REPORT_PERMISSION_KEYS } from "./reports";
import { REPORTS } from "../reports/catalogue";

describe("permission matrix (D-0140)", () => {
  it("holds every catalogue key exactly once, in the group it belongs to", () => {
    const seen: string[] = [];
    for (const g of PERMISSION_GROUPS) {
      const keys = [...(PERMISSION_MATRIX[g.id] ?? []).flatMap(rowKeys), ...(g.id === REPORTS_GROUP ? REPORT_PERMISSION_KEYS : [])];
      expect([...keys].sort()).toEqual([...g.keys].sort());
      seen.push(...keys);
    }
    expect(seen.length).toBe(new Set(seen).size);
    expect(new Set(seen)).toEqual(new Set(PERMISSION_KEYS));
    expect(Object.keys(PERMISSION_MATRIX).sort()).toEqual(PERMISSION_GROUPS.map((g) => g.id).sort());
  });

  it("puts every report in exactly one report group, with a view and an export key", () => {
    const grouped = REPORT_GROUPS.flatMap((g) => g.reports);
    expect([...grouped].sort()).toEqual(REPORTS.map((r) => r.id).sort());
    expect(REPORT_ORDER).toEqual(REPORTS.map((r) => r.id));
    for (const id of REPORT_ORDER) {
      expect(REPORT_PERMISSION_KEYS).toContain(`reports.${id}.view`);
      expect(REPORT_PERMISSION_KEYS).toContain(`reports.${id}.export`);
    }
  });
});
