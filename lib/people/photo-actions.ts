"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/lib/admin/actions";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";
import type { PhotoFault } from "./photo";

/** Saves the signed-in person's own photo, or removes it (null). `fault`: why the device could not read the picture. */
export async function savePhotoAction(cid: string, photo: string | null, fault?: PhotoFault): Promise<ActionState> {
  if (fault) return failWith(z.enum(["invalid_photo", "photo_too_large", "photo_too_small"]).catch("invalid_photo").parse(fault));
  const p = z.object({ cid: z.uuid(), photo: z.string().min(1).max(210_000).nullable() }).safeParse({ cid, photo });
  if (!p.success) return failWith("invalid_photo");
  const r = await rpc("save_my_photo", { p_client_event_id: p.data.cid, p_photo: p.data.photo });
  if (!r.ok) return failWith(r.code);
  revalidatePath("/", "layout");
  return { ok: true, at: Date.now() };
}
