import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LIST_PROBLEMS, listDay, listMobile, parseBookingList } from "./list";

describe("a list of bookings", () => {
  it("reads a mobile however it was typed, and never cuts a wrong one to fit", () => {
    for (const x of ["9876543210", "09876543210", "919876543210", "+91 98765 43210", "0091 98765-43210", "+91 09876543210"]) expect(listMobile(x, "+91"), x).toBe("+919876543210");
    for (const x of ["98765432101", "98765", "9876x43210", ""]) expect(listMobile(x, "+91"), x).toBe(x);
    expect(listMobile("+971 50 123 4567", "+91")).toBe("+971501234567");
  });

  it("reads the rows of a sheet: Excel dates and times, own words in the header, empty rows, and the row's own number", () => {
    const r = parseBookingList([
      ["Name", "Mobile", "Teller", "Date", "Shift start"],
      [" Asha ", 9876543210, "Leena", new Date(Date.UTC(2026, 11, 14)), 0.375],
      [null, "", null, null, null],
      ["Ravi", "98765 43211", "Arjun", "14/12/2026", "2 pm"],
      ["Mina", "98765 43212", "Arjun", "2026-12-14", "09:30 AM"],
      ["Noor", "98765 43213", "Arjun", "soon", "late"],
    ], "+91", { provider: "Teller" });
    expect(r).toEqual({ ok: true, rows: [
      { row: 2, phone: "+919876543210", name: "Asha", date: "2026-12-14", provider: "Leena", shift: "09:00" },
      { row: 4, phone: "+919876543211", name: "Ravi", date: "2026-12-14", provider: "Arjun", shift: "14:00" },
      { row: 5, phone: "+919876543212", name: "Mina", date: "2026-12-14", provider: "Arjun", shift: "09:30" },
      { row: 6, phone: "+919876543213", name: "Noor", date: "soon", provider: "Arjun", shift: "late" },
    ] });
  });

  it("reads a day the way the company writes it, with two or four digits for the year, and guesses nothing", () => {
    for (const x of ["05/06/26", "5.6.2026", "05-06-2026 10:30", "2026-06-05", "2026-06-05T00:00:00", "05/06/2026, 10:30 am"]) expect(listDay(x), x).toBe("2026-06-05");
    for (const x of ["05/06/26", "05/06/2026"]) expect(listDay(x, true), x).toBe("2026-05-06");
    // No such day, or no day at all: it stays as typed, and the database refuses it.
    for (const x of ["31/02/2026", "14/14/26", "tomorrow", "5/6", "12/2026", ""]) expect(listDay(x), x).toBe(x);
    expect(listDay("14/12/26", true)).toBe("14/12/26");
  });

  it("refuses two columns of one name, because only one of them could be read", () => {
    expect(parseBookingList([["Mobile", "Name", "Name (guardian)", "Date", "Provider"], ["1", "a", "b", "c", "d"]], "+91")).toEqual({ ok: false, problem: "column_twice", columns: ["name"] });
  });

  it("says what is missing before it looks at any row", () => {
    expect(parseBookingList([["Name", "Mobile"], ["A", "1"]], "+91")).toEqual({ ok: false, problem: "missing_columns", columns: ["date", "provider"] });
    expect(parseBookingList([["Name"]], "+91")).toEqual({ ok: false, problem: "empty" });
    expect(parseBookingList([["mobile", "name", "date", "provider"], ...Array.from({ length: 201 }, () => ["1", "a", "b", "c"])], "+91")).toEqual({ ok: false, problem: "too_many" });
  });

  it("has a sentence for every reason of the database", () => {
    const sql = fs.readFileSync(path.resolve(__dirname, "../../supabase/migrations/20270104000400_bookings_from_a_list.sql"), "utf8");
    expect([...new Set([...sql.matchAll(/v_bad \|\| '([a-z_]+)'::text/g)].map((m) => m[1]!))].sort()).toEqual(Object.keys(LIST_PROBLEMS).sort());
  });
});
