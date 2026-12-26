"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { rpc } from "@/lib/server/rpc";

const uuid = z.uuid();

/** A manager has looked at a check-in that was made without internet (06 §5). */
export async function offlineReviewDoneAction(cid: string, replayId: string): Promise<{ ok: true; data: { ok: true } } | { ok: false; code: string }> {
  if (!uuid.safeParse(cid).success || !uuid.safeParse(replayId).success) return { ok: false, code: "invalid_value" };
  const r = await rpc<{ ok: true }>("offline_review_done", { p_client_event_id: cid, p_replay_id: replayId });
  if (r.ok) revalidatePath("/live");
  return r;
}
