import { describe, expect, it } from "vitest";
import { createT, GENERIC_LABELS } from "@/lib/labels/format";
import { isHere } from "@/lib/nav/here";
import { buildTenantMenu } from "@/lib/nav/menu";
import { reportKey } from "@/lib/permissions/reports";
import { isTotalRow, REPORTS } from "./catalogue";
import { familyOf, REPORT_FAMILIES } from "./families";

const t = createT(GENERIC_LABELS);

describe("report families (D-0490)", () => {
  it("holds every report exactly once", () => {
    expect(REPORT_FAMILIES.flatMap((f) => f.reports).sort()).toEqual(REPORTS.map((r) => r.id).sort());
    for (const r of REPORTS) expect(familyOf(r.id).reports).toContain(r.id);
  });

  it("opens each family at the first report a person may see, and leaves out a family without one", () => {
    const mine = new Set([reportKey("service", "view"), reportKey("lost", "view")]);
    const { reports } = buildTenantMenu({ t, can: (k) => mine.has(k) });
    expect(reports.items.map((i) => i.href)).toEqual(["/reports/service", "/reports/lost"]);
    expect(isHere(reports.items[0]!.paths, "/reports/service")).toBe(true);
    expect(isHere(reports.items[0]!.paths, "/reports/lost")).toBe(false);
  });
});

it("a report with a column called total has no total line for it", () => {
  expect(isTotalRow({ provider: "Arjun", total: 138 })).toBe(false);
  expect(isTotalRow({ provider: "Nobody", total: true })).toBe(true);
  expect(isTotalRow({ provider: "Arjun" })).toBe(false);
});
