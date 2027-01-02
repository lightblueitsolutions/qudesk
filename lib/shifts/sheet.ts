/**
 * Weekly shift sheet parsing (03 §1.7). Turns the rows of an .xlsx or .csv file into the
 * text records `upload_shifts` checks. Pure and unit-tested; the database does the real
 * validation, so this only normalises shapes (dates, times, header names).
 */

export const SHEET_COLUMNS = [
  "date", "start", "end", "counter", "provider", "prebook_cap", "prebook_block",
  "walkin_cap", "walkin_block", "online_cap", "overrun_minutes", "hall",
] as const;
export type SheetColumn = (typeof SHEET_COLUMNS)[number];
export type SheetRecord = Partial<Record<SheetColumn, string>>;

export const SHEET_REQUIRED: SheetColumn[] = ["date", "start", "end", "counter", "provider"];

export type ParseResult<C extends string = SheetColumn> = { ok: true; rows: Partial<Record<C, string>>[] } | { ok: false; problem: "empty" | "missing_columns" | "too_many_rows"; columns?: string[] };

export const pad = (n: number) => String(n).padStart(2, "0");

function cellText(v: unknown, column: string): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) {
    // Spreadsheet times are dates on 30 Dec 1899; real dates are after 1900.
    if (column === "start" || column === "end" || v.getUTCFullYear() < 1901) return `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`;
    return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  }
  if (typeof v === "number" && (column === "start" || column === "end") && v >= 0 && v < 1) {
    const minutes = Math.round(v * 24 * 60);
    return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  }
  const s = String(v).trim();
  if (column === "date" || column.endsWith("_on")) {
    const dmy = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (dmy) return `${dmy[3]}-${pad(Number(dmy[2]))}-${pad(Number(dmy[1]))}`;
  }
  return s;
}

export const normaliseHeader = (h: unknown) => String(h ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/\(.*\)/, "").replace(/_+$/, "");

/** The rows of any sheet whose first row names its columns; blank rows are dropped. */
export function parseSheet<C extends string>(table: unknown[][], columns: readonly C[], required: readonly C[], maxRows: number): ParseResult<C> {
  const nonEmpty = table.filter((r) => r.some((c) => c !== null && c !== undefined && String(c).trim() !== ""));
  if (nonEmpty.length < 2) return { ok: false, problem: "empty" };
  const header = nonEmpty[0]!.map(normaliseHeader);
  const missing = required.filter((c) => !header.includes(c));
  if (missing.length) return { ok: false, problem: "missing_columns", columns: missing };
  const body = nonEmpty.slice(1);
  if (body.length > maxRows) return { ok: false, problem: "too_many_rows" };
  const rows = body.map((r) => {
    const rec: Partial<Record<C, string>> = {};
    header.forEach((h, i) => {
      if ((columns as readonly string[]).includes(h)) rec[h as C] = cellText(r[i], h);
    });
    return rec;
  });
  return { ok: true, rows };
}

export const parseShiftSheet = (table: unknown[][], maxRows = 2000): ParseResult => parseSheet(table, SHEET_COLUMNS, SHEET_REQUIRED, maxRows);

/** RFC 4180 CSV: commas, double-quoted fields, "" escapes, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); out.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) { row.push(field); out.push(row); }
  return out;
}

/**
 * A filled-in sample of the weekly sheet (D-0131), built from the location's own service
 * counters and providers so it uploads as it is: two shifts a day for the first two days,
 * one with every optional column filled in and one with only the required ones.
 */
export function sampleShiftSheet(firstDate: string, counters: string[], providers: string[]): string[][] {
  const day = (n: number) => {
    const d = new Date(`${firstDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const counter = (i: number) => counters[i % Math.max(counters.length, 1)] ?? "";
  const provider = (i: number) => providers[i % Math.max(providers.length, 1)] ?? "";
  const row = (r: Partial<Record<SheetColumn, string>>) => SHEET_COLUMNS.map((c) => r[c] ?? "");
  return [
    [...SHEET_COLUMNS],
    row({ date: day(0), start: "09:00", end: "13:00", counter: counter(0), provider: provider(0), prebook_cap: "20", prebook_block: "hard", walkin_cap: "10", walkin_block: "soft", online_cap: "5", overrun_minutes: "15" }),
    row({ date: day(0), start: "14:00", end: "18:00", counter: counter(1), provider: provider(1) }),
    row({ date: day(1), start: "09:00", end: "13:00", counter: counter(0), provider: provider(0), prebook_cap: "20", prebook_block: "soft" }),
    row({ date: day(1), start: "14:00", end: "18:00", counter: counter(1), provider: provider(1) }),
  ];
}

/** RFC 4180 CSV text for a table; the inverse of parseCsv. */
export function toCsv(table: string[][]): string {
  const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return table.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
