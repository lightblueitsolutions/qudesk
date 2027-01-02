/** One cell of a CSV file. What a spreadsheet would run as a formula gets an apostrophe in front, so it stays text. */
export function csvCell(v: unknown): string {
  const s = String(v ?? "");
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** A whole file: the first characters tell a spreadsheet that it is UTF-8. */
export const csvFile = (lines: unknown[][]): string => `\uFEFF${lines.map((l) => l.map(csvCell).join(",")).join("\r\n")}\r\n`;
