import { describe, expect, it } from "vitest";
import { csvCell, csvFile } from "./csv";

describe("cells of a CSV file", () => {
  it("never start a formula", () => {
    for (const s of ["=1+1", "+1", "-1", "@SUM(A1)", "\t=1", "\r=1"]) expect(csvCell(s).replace(/^"/, "").startsWith("'")).toBe(true);
    expect(csvCell("plain")).toBe("plain");
  });

  it("keep commas, quotes and new lines inside one cell", () => {
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell("a\nb")).toBe('"a\nb"');
    expect(csvCell(null)).toBe("");
    expect(csvFile([["A", "B"], [1, undefined]])).toBe("\uFEFFA,B\r\n1,\r\n");
  });
});
