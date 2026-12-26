import "server-only";

import { cookies } from "next/headers";
import { z } from "zod";

/** The source counter is the counter this user chose today at this branch, if any (03 §2 Source). */
export async function sourceCounter(locationId: string): Promise<string | null> {
  const [loc, id] = ((await cookies()).get("qd_counter")?.value ?? "").split(":");
  return loc === locationId && id && z.uuid().safeParse(id).success ? id : null;
}
