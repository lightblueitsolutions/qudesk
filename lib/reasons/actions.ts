"use server";

import { z } from "zod";
import { reasonsFor } from "./data";
import { REASON_TYPES, type Reason, type ReasonType } from "./types";

/** The reasons for a picker that opens after the page was made. Row-level security decides what is read. */
export async function reasonsAction(type: ReasonType, location: string): Promise<Reason[]> {
  const p = z.object({ type: z.enum(REASON_TYPES.map((t) => t.key)), location: z.uuid() }).safeParse({ type, location });
  return p.success ? reasonsFor(p.data.type, p.data.location) : [];
}
