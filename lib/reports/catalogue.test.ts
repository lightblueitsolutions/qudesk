import { describe, expect, it } from "vitest";
import { GENERIC_LABELS, formatText } from "@/lib/labels/format";
import { cellText, columnMedians, columnsFor, formatCell, REPORTS, reportById, rowNameKeys, rowsFor, toCsv, type ReportData } from "./catalogue";

const data = (report: string, rows: Record<string, unknown>[], extra: Record<string, unknown> = {}): ReportData =>
  ({ report, from: "2026-12-12", to: "2026-12-12", rows, ...extra });

describe("report catalogue", () => {
  it("lists the 16 reports of 04 §5 in order", () => {
    expect(REPORTS.map((r) => r.n)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    expect(new Set(REPORTS.map((r) => r.id)).size).toBe(16);
  });

  it("every placeholder resolves with the generic words", () => {
    for (const r of REPORTS) {
      for (const s of [r.title, r.note, r.chart.title, ...r.columns.map((c) => c.label)]) {
        expect(formatText(s, GENERIC_LABELS), `${r.id}: ${s}`).not.toMatch(/\{[A-Za-z_.]+\}/);
      }
    }
  });

  it("onward visits: one column per touchpoint and pipeline, and a before-service row", () => {
    const def = reportById("onward")!;
    const d = data("onward", [
      { provider: "Leena", served: 2, any_pct: 50, any_pct_prev: 40, targets: { a: { n: 1, pct: 50 } } },
      { provider: "Arjun", served: 2, any_pct: 0, any_pct_prev: null, targets: {} },
    ], { targets: [{ id: "a", name: "Document check", type: "touchpoint" }, { id: "b", name: "Kit issue", type: "pipeline" }], before_service: { a: 3 } });
    const cols = columnsFor(def, d, { grouped: false, split: "none" });
    expect(cols.map((c) => c.key)).toEqual(["provider", "served", "t:a", "t:b", "any_pct", "change"]);
    const rows = rowsFor(def, d);
    expect(rows[0]).toMatchObject({ "t:a": 50, "t:b": 0, change: 10 });
    expect(rows[1]).toMatchObject({ "t:a": 0, change: null });
    expect(rows[2]).toMatchObject({ provider: "Before any {service}, number of {visit_plural}", "t:a": 3, total: true });
  });

  it("the before-service row holds numbers of visits, not shares", () => {
    const def = reportById("onward")!;
    const [row] = rowsFor(def, { report: "onward", from: "2026-12-01", to: "2026-12-01", rows: [], targets: [{ id: "x", type: "touchpoint", name: "Document check" }], before_service: { x: 3 } } as never);
    expect(row).toMatchObject({ provider: "Before any {service}, number of {visit_plural}", "t:x": 3 });
    expect(cellText({ key: "t:x", label: "", kind: "pct" }, row!)).toBe("3");
    expect(cellText({ key: "t:x", label: "", kind: "pct" }, { "t:x": 3 })).toBe("3%");
  });
  it("splits name or drop the split column; grouping adds the location first", () => {
    const def = reportById("service")!;
    expect(columnsFor(def, data("service", []), { grouped: false, split: "none" }).some((c) => c.key === "split")).toBe(false);
    const cols = columnsFor(def, data("service", []), { grouped: true, split: "weekday" });
    expect(cols[0]!.key).toBe("location");
    expect(cols.find((c) => c.key === "split")).toMatchObject({ label: "Weekday", kind: "weekday" });
    expect(columnsFor(reportById("mix")!, data("mix", []), { grouped: false, split: "day" })[0]!.key).toBe("date");
  });

  it("formats medians, drift, percentages and points", () => {
    expect(formatCell("min", 13)).toBe("13.0 min");
    expect(formatCell("drift", -8)).toBe("−8.0 min");
    expect(formatCell("drift", 3.5)).toBe("+3.5 min");
    expect(formatCell("pct", 33.3)).toBe("33.3%");
    expect(formatCell("pct", 50)).toBe("50%");
    expect(formatCell("pts", 10)).toBe("+10.0 pts");
    expect(formatCell("weekday", 6)).toBe("Sat");
    expect(formatCell("hour", 9)).toBe("09:00");
    expect(formatCell("min", null)).toBe("—");
    expect(formatCell("num", 3.25)).toBe("3.3");
    expect(formatCell("date", "2026-12-07")).toBe("2026-12-07");
    expect(formatCell("date", "2026-12-07", "en-IN", "DD/MM/YYYY")).toBe("07/12/2026");
    expect(formatCell("date", "2026-12-07", "en-IN", "ddd, DD MMM YYYY")).toBe("Mon, 07 Dec 2026");
  });

  it("flags discipline counts above the column median", () => {
    const def = reportById("discipline")!;
    const m = columnMedians(def.columns, [{ undo: 0 }, { undo: 1 }, { undo: 5 }]);
    expect(m.get("undo")).toBe(1);
  });

  it("writes CSV that a spreadsheet cannot run as a formula", () => {
    const cols = [{ key: "user", label: "Staff member", kind: "text" as const }, { key: "n", label: "N", kind: "int" as const }];
    const csv = toCsv(["Staff member", "N"], cols, [{ user: "=HYPERLINK(1)", n: 2 }, { user: 'A "quoted", name', n: null }]);
    expect(csv).toBe(`Staff member,N\r\n'=HYPERLINK(1),2\r\n"A ""quoted"", name",\r\n`);
  });
});

it("a bar is named after everything that makes its row", () => {
  const names = (id: string, label: string, grouped = false) => rowNameKeys(columnsFor(reportById(id)!, { rows: [] } as unknown as ReportData, { grouped, split: "none" }), label, grouped);
  const of = (label: string) => REPORTS.filter((r) => r.chart.kind === "bars" && r.chart.label === label).map((r) => r.id);
  for (const id of of("hour")) expect(names(id, "hour")).toEqual(["provider", "hour"]);
  for (const id of of("source")) expect(names(id, "source")).toEqual(["source", "user"]);
  for (const id of of("provider")) expect(names(id, "provider", true)).toEqual(["location", "provider"]);
});
