import { parseSheet, type ParseResult } from "@/lib/shifts/sheet";

export const HOLIDAY_COLUMNS = ["name", "starts_on", "ends_on", "repeats", "applies_to"] as const;
export type HolidayColumn = (typeof HOLIDAY_COLUMNS)[number];
export type HolidayRecord = Partial<Record<HolidayColumn, string>>;
export const HOLIDAY_REQUIRED: HolidayColumn[] = ["name", "starts_on"];
export const MOST_HOLIDAYS = 300;

export const parseHolidaySheet = (table: unknown[][]): ParseResult<HolidayColumn> => parseSheet(table, HOLIDAY_COLUMNS, HOLIDAY_REQUIRED, MOST_HOLIDAYS);

/** A sample that uploads as it is: one day for everyone every year, three days, and one day at two places. */
export function sampleHolidaySheet(year: number, codes: string[]): string[][] {
  return [
    [...HOLIDAY_COLUMNS],
    ["New Year's Day", `${year}-01-01`, "", "yes", "All"],
    ["Yearly stocktaking", `${year}-03-29`, `${year}-03-31`, "no", "All"],
    ["Local festival", `${year}-08-15`, "", "no", codes.slice(0, 2).join("; ") || "All"],
  ];
}
