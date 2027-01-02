import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** The records of the project: numbers given once, nothing left out silently, counts that are counted (D-0481). */
const read = (path: string) => readFileSync(path, "utf8");
const cells = (row: string) => row.slice(1, row.lastIndexOf("|")).split(/(?<!\\)\|/).map((c) => c.trim());
const twice = (list: string[]) => [...new Set(list.filter((x, i) => list.indexOf(x) !== i))];

describe("the decision log", () => {
  const text = read("docs/decision-log.md");
  const rows = text.split("\n").filter((l) => /^\| D-\d{4} \|/.test(l));

  it("uses every number once; D-0154 is the one old exception, and says so", () => {
    expect(twice(rows.map((r) => r.slice(2, 8)))).toEqual(["D-0154"]);
    expect(rows.filter((r) => r.startsWith("| D-0154")).length).toBe(2);
    expect(text).toContain("This number was used twice");
  });

  it("names who decided and why in every row", () => {
    expect(rows.filter((r) => cells(r).length < 6 || cells(r).slice(1, 5).some((c) => !c)).map((r) => r.slice(2, 8))).toEqual([]);
  });

  it("notes every number up to D-0239 that was never used", () => {
    const used = new Set(rows.map((r) => Number(r.slice(4, 8))));
    const note = text.split("\n").find((l) => l.startsWith("**Numbers never used:**")) ?.split(".")[0] ?? "";
    const noted = new Set([...note.matchAll(/D-(\d{4})(?: to D-(\d{4}))?/g)].flatMap(([, a, b]) =>
      Array.from({ length: Number(b ?? a) - Number(a) + 1 }, (_, i) => Number(a) + i)));
    const gaps = Array.from({ length: 239 }, (_, i) => i + 1).filter((n) => !used.has(n));
    expect([...noted].filter((n) => n <= 239)).toEqual(gaps);
  });
});

describe("the feature ledger", () => {
  const rows = read("docs/feature-ledger.md").split("\n").filter((l) => /^\| \d+ \|/.test(l)).map(cells);

  it("gives every promise its own number", () => {
    expect(twice(rows.map((r) => r[0]!))).toEqual([]);
  });

  it("counts in the table at the top what stands in the rows", () => {
    const table: Record<string, number> = Object.fromEntries([...read("docs/feature-ledger.md").matchAll(/^\| \**([A-Z ]+|Total)\** \| \**(\d+)\** \|/gm)].map((m) => [m[1], Number(m[2])]));
    const count = (state: string) => rows.filter((r) => r[3] === state).length;
    const { Total, ...states } = table;
    expect(states).toEqual(Object.fromEntries(Object.keys(states).map((s) => [s, count(s)])));
    expect(Total).toBe(rows.length);
    expect(Object.values(states).reduce((a, b) => a + b, 0)).toBe(rows.length);
  });
});

describe("the security review", () => {
  it("describes each control and each function once", () => {
    const names = read("docs/security-review.md").split("\n").filter((l) => /^\| (?!---|Control|Route|Function)/.test(l)).map((l) => cells(l)[0]!);
    expect(names.length).toBeGreaterThan(200);
    expect(twice(names)).toEqual([]);
  });
});
