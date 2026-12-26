import { describe, expect, it, vi } from "vitest";
import { Unreachable } from "@/lib/server/trouble";
import { allRows, allRowsOf } from "./all-rows";

const table = (n: number) => Array.from({ length: n }, (_, i) => i);
/** Answers like the database: never more than 1,000 rows. */
const reader = (rows: number[]) => vi.fn((from: number, to: number) => Promise.resolve({ data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null as { message: string } | null }));

describe("reading a whole list", () => {
  it.each([0, 7, 999, 1000, 1001, 2500])("gives all of %i rows, each once", async (n) => {
    expect(await allRows<number>(reader(table(n)))).toEqual(table(n));
  });
  it("asks once when everything fits", async () => {
    const r = reader(table(20));
    await allRows(r);
    expect(r).toHaveBeenCalledTimes(1);
  });
  it("is an error rather than an empty list when the first part fails, except for somebody who may not read it", async () => {
    await expect(allRows(() => Promise.resolve({ data: null, error: { code: "57014" } }))).rejects.toThrow();
    expect(await allRows(() => Promise.resolve({ data: null, error: { code: "42501" } }))).toEqual([]);
  });
  it("says that the database can't be reached when that is the reason", async () => {
    await expect(allRows(() => Promise.resolve({ data: null, error: { code: "57014" }, status: 500 }))).rejects.toBeInstanceOf(Unreachable);
    await expect(allRows(() => Promise.resolve({ data: null, error: { message: "fetch failed" }, status: 0 }))).rejects.toBeInstanceOf(Unreachable);
    await expect(allRows(() => Promise.resolve({ data: null, error: { code: "42703" }, status: 400 }))).rejects.not.toBeInstanceOf(Unreachable);
  });
  it("asks for many records by their ids in parts that fit in one address", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `id-${i}`);
    const page = vi.fn((part: string[], from: number) => Promise.resolve({ data: from ? [] : part, error: null }));
    expect(await allRowsOf<string>(ids, page)).toEqual(ids);
    expect(page.mock.calls.map(([part]) => part.length)).toEqual([100, 100, 50]);
    expect(await allRowsOf([], page)).toEqual([]);
  });
  it("is an error rather than a short list when a later part fails", async () => {
    await expect(allRows((from) => Promise.resolve(from ? { data: null, error: { message: "down" } } : { data: table(1000), error: null }))).rejects.toThrow();
  });
});
