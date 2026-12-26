import "server-only";

import { readSheet } from "read-excel-file/node";
import { parseCsv } from "@/lib/shifts/sheet";

/** The rows of an uploaded .xlsx or .csv file of at most 2 MB. The file is read in memory and never stored. */
export async function readUpload(file: unknown): Promise<{ ok: true; table: unknown[][] } | { ok: false; code: string }> {
  if (!(file instanceof File) || file.size === 0) return { ok: false, code: "empty_upload" };
  if (file.size > 2 * 1024 * 1024) return { ok: false, code: "upload_too_large" };
  const name = file.name.toLowerCase();
  if (!name.endsWith(".csv") && !name.endsWith(".xlsx")) return { ok: false, code: "upload_wrong_type" };
  try {
    return { ok: true, table: name.endsWith(".csv") ? parseCsv(await file.text()) : ((await readSheet(Buffer.from(await file.arrayBuffer()))) as unknown[][]) };
  } catch {
    return { ok: false, code: "upload_unreadable" };
  }
}
