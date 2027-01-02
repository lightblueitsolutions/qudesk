import "server-only";

import { readSheet } from "read-excel-file/node";
import { parseCsv } from "@/lib/shifts/sheet";

/** The rows of an uploaded .xlsx or .csv file of at most 1 MB, the most a form may carry. The file is read in memory and never stored. */
export async function readUpload(file: unknown): Promise<{ ok: true; table: unknown[][] } | { ok: false; code: string }> {
  if (!(file instanceof File) || file.size === 0) return { ok: false, code: "empty_upload" };
  if (file.size > 1_000_000) return { ok: false, code: "upload_too_large" };
  const name = file.name.toLowerCase();
  if (!name.endsWith(".csv") && !name.endsWith(".xlsx")) return { ok: false, code: "upload_wrong_type" };
  try {
    return { ok: true, table: name.endsWith(".csv") ? parseCsv(new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer())) : ((await readSheet(Buffer.from(await file.arrayBuffer()))) as unknown[][]) };
  } catch {
    // A CSV in the letters of an older Windows would turn names into question marks.
    if (name.endsWith(".csv")) return { ok: false, code: "upload_not_utf8" };
    return { ok: false, code: "upload_unreadable" };
  }
}
