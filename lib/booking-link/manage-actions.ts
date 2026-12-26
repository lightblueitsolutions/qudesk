"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/lib/admin/actions";
import { qrSvg } from "@/lib/print/qr";
import { failWith } from "@/lib/server/fail";
import { newLongCode } from "@/lib/server/long-code";
import { rpc } from "@/lib/server/rpc";
import { siteUrl } from "@/lib/server/site-url";

/** Making and renewing public {booking} links (D-0383). The full address leaves the server once, to who made it. */

const SLUG = z.string().regex(/^[a-z0-9-]{1,40}$/);
const idOf = (f: FormData, k: string) => { const v = z.uuid().safeParse(f.get(k)); return v.success ? v.data : null; };

async function shown(f: FormData, slug: string, code: string): Promise<ActionState> {
  const link = `${await siteUrl()}/b/${slug}/${code}`;
  return { ok: true, at: Date.now(), link, linkFor: String(f.get("cid") ?? ""), linkQr: qrSvg(link, 4) };
}

/** Pressed twice, the second press gets the first answer; its own code was never kept, so it cannot show an address. */
const MADE = "This link is already made. Close this, then choose Make a new address to see one.";

const NewLink = z.object({ label: z.string().trim().max(120), provider_id: z.union([z.literal(""), z.uuid()]), expires_on: z.union([z.literal(""), z.iso.date()]) });

export async function addBookingLinkAction(slug: string, _: ActionState, f: FormData): Promise<ActionState> {
  const p = NewLink.safeParse({ label: f.get("label"), provider_id: f.get("provider_id") ?? "", expires_on: f.get("expires_on") ?? "" });
  if (!p.success || !SLUG.safeParse(slug).success) return failWith("invalid_setting");
  const { code, hash } = newLongCode();
  const r = await rpc<{ code_hash: string }>("save_booking_link", {
    p_client_event_id: idOf(f, "cid") ?? randomUUID(), p_location_id: idOf(f, "location_id"), p_link_id: null,
    p: { ...p.data, active: f.getAll("active").some((v) => v === "on" || v === "true"), code_hash: hash },
  });
  if (!r.ok) return failWith(r.code);
  revalidatePath("/settings/booking-links");
  return r.data.code_hash === hash ? shown(f, slug, code) : { ok: false, at: Date.now(), error: MADE };
}

export async function renewBookingLinkAction(slug: string, _: ActionState, f: FormData): Promise<ActionState> {
  const id = idOf(f, "id");
  if (!id || !SLUG.safeParse(slug).success) return failWith("not_found");
  const { code, hash } = newLongCode();
  const r = await rpc<{ code_hash: string }>("renew_booking_link", { p_client_event_id: idOf(f, "cid") ?? randomUUID(), p_link_id: id, p_code_hash: hash });
  if (!r.ok) return failWith(r.code);
  revalidatePath("/settings/booking-links");
  return r.data.code_hash === hash ? shown(f, slug, code) : { ok: false, at: Date.now(), error: MADE };
}

export async function endOldBookingCodeAction(_: ActionState, f: FormData): Promise<ActionState> {
  const id = idOf(f, "id");
  if (!id) return failWith("not_found");
  const r = await rpc("end_old_booking_code", { p_client_event_id: idOf(f, "cid") ?? randomUUID(), p_link_id: id });
  if (!r.ok) return failWith(r.code);
  revalidatePath("/settings/booking-links");
  return { ok: true, at: Date.now() };
}
