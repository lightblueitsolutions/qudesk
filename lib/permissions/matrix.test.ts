import { describe, expect, it } from "vitest";
import { PERMISSION_KEYS } from "./catalogue";
import { PERMISSION_GROUPS } from "./groups";
import { DAY_CARDS, MATRIX_COLUMNS, SETTINGS_CARDS, SWITCH_GROUP, SWITCH_KEYS, rowKeys } from "./matrix";
import { SETTINGS_SCREENS } from "../settings/screens";
import { REPORT_GROUPS, REPORT_ORDER, REPORT_PERMISSION_KEYS } from "./reports";
import { REPORTS } from "../reports/catalogue";

describe("Role Master grid (D-0140, D-0161)", () => {
  it("holds every catalogue key exactly once", () => {
    const seen = [...DAY_CARDS, ...SETTINGS_CARDS].flatMap((c) => c.rows.flatMap(rowKeys));
    seen.push(...SWITCH_KEYS, ...REPORT_PERMISSION_KEYS);
    expect(seen.length).toBe(new Set(seen).size);
    expect(new Set(seen)).toEqual(new Set(PERMISSION_KEYS));
  });

  it("day-to-day cards name real permission groups", () => {
    for (const c of DAY_CARDS) if (c.groupId) expect(PERMISSION_GROUPS.map((g) => g.id)).toContain(c.groupId);
    expect(PERMISSION_GROUPS.find((g) => g.id === SWITCH_GROUP)!.keys).toEqual(expect.arrayContaining([...SWITCH_KEYS]));
  });

  it("gives every settings screen one row with its View key, except Super Admin only screens", () => {
    expect(SETTINGS_CARDS.flatMap((c) => c.rows.map((r) => r.view))).toEqual(SETTINGS_SCREENS.filter((s) => !s.superAdminOnly).map((s) => `${s.prefix}.view`));
  });

  it("has a separate Export column holding every export key of the module grid (D-0181)", () => {
    expect(MATRIX_COLUMNS.map((c) => c.label)).toEqual(["View", "Create & edit", "Delete", "Export"]);
    const rows = [...DAY_CARDS, ...SETTINGS_CARDS].flatMap((c) => c.rows);
    expect(rows.filter((r) => r.export).map((r) => r.export)).toEqual(["audit.export"]);
    expect(rows.flatMap((r) => r.other ?? []).filter((k) => k.endsWith(".export"))).toEqual([]);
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
