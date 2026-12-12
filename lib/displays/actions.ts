"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { loadShell } from "@/lib/context/shell";
import { formatText, GENERIC_LABELS } from "@/lib/labels/format";
import { messageFor } from "@/lib/server/errors";
import { rpc } from "@/lib/server/rpc";
import { supabaseServer } from "@/lib/supabase/server";

/**
 * Display preview, test voice and the organisation's own voice clips (03 §12, ux-spec 10.8).
 * Clip files go to the organisation's folder in the "voice" bucket with the signed-in
 * user's own session (Storage policies check the folder and displays.manage); the database
 * function then records the clip.
 */
export type Result<T> = { ok: true; data: T } | { ok: false; error: string; code: string };

async function fail(code: string): Promise<{ ok: false; error: string; code: string }> {
  const shell = await loadShell();
  const labels = shell.kind === "tenant" ? shell.ctx.labels : GENERIC_LABELS;
  return { ok: false, error: formatText(messageFor(code), labels), code };
}
const uuid = z.uuid();

export async function displayPreviewAction(displayId: string): Promise<Result<unknown>> {
  if (!uuid.safeParse(displayId).success) return fail("not_found");
  const r = await rpc("display_preview", { p_display_id: displayId });
  return r.ok ? { ok: true, data: r.data } : fail(r.code);
}

export async function testVoiceAction(displayId: string): Promise<Result<{ ok: boolean }>> {
  if (!uuid.safeParse(displayId).success) return fail("not_found");
  const r = await rpc<{ ok: boolean }>("display_test_voice", { p_client_event_id: crypto.randomUUID(), p_display_id: displayId });
  return r.ok ? { ok: true, data: r.data } : fail(r.code);
}

const CLIP_KEY = /^(n\/([0-9]|[1-9][0-9]{1,2})|phrase\/(token_number|please_go_to|recall|counter)|letter\/[a-z]|counter\/[0-9a-f-]{36})$/;
const TYPES: Record<string, string> = { "audio/mpeg": "mp3", "audio/ogg": "ogg", "audio/wav": "wav", "audio/x-wav": "wav", "audio/webm": "webm", "audio/mp4": "m4a" };
const MAX_BYTES = 800 * 1024; // under the 1 MB server action body limit

export async function uploadClipAction(f: FormData): Promise<Result<{ id: string }>> {
  const shell = await loadShell();
  if (shell.kind !== "tenant") return fail("forbidden");
  const language = String(f.get("language") ?? "");
  const key = String(f.get("clip_key") ?? "");
  const file = f.get("file");
  if (!["en", "ml"].includes(language) || !CLIP_KEY.test(key)) return fail("invalid_value");
  if (!(file instanceof File) || file.size === 0) return fail("invalid_value");
  if (file.size > MAX_BYTES) return fail("file_too_large");
  const ext = TYPES[file.type];
  if (!ext) return fail("invalid_file_type");
  const path = `${shell.ctx.organisation.id}/${crypto.randomUUID()}.${ext}`;
  const db = await supabaseServer();
  const up = await db.storage.from("voice").upload(path, file, { contentType: file.type, upsert: false });
  if (up.error) return fail("upload_failed");
  const r = await rpc<{ id: string; replaced_path: string | null }>("save_voice_clip", {
    p_client_event_id: crypto.randomUUID(), p_language: language, p_clip_key: key, p_storage_path: path,
  });
  if (!r.ok) { await db.storage.from("voice").remove([path]); return fail(r.code); }
  if (r.data.replaced_path) await db.storage.from("voice").remove([r.data.replaced_path]);
  revalidatePath("/settings/displays");
  return { ok: true, data: { id: r.data.id } };
}

export async function deleteClipAction(clipId: string): Promise<Result<{ ok: true }>> {
  if (!uuid.safeParse(clipId).success) return fail("not_found");
  const r = await rpc<{ storage_path: string }>("delete_voice_clip", { p_client_event_id: crypto.randomUUID(), p_clip_id: clipId });
  if (!r.ok) return fail(r.code);
  const db = await supabaseServer();
  await db.storage.from("voice").remove([r.data.storage_path]);
  revalidatePath("/settings/displays");
  return { ok: true, data: { ok: true } };
}

const LOGO_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const LOGO_MAX_BYTES = 500 * 1024; // the "brand" bucket allows 512 KB

/** Uploads a location's logo for its TVs (D-0102), replacing the old file. */
export async function uploadLocationLogoAction(f: FormData): Promise<Result<{ path: string }>> {
  const shell = await loadShell();
  if (shell.kind !== "tenant") return fail("forbidden");
  const locationId = String(f.get("location_id") ?? "");
  const file = f.get("file");
  if (!uuid.safeParse(locationId).success) return fail("not_found");
  if (!(file instanceof File) || file.size === 0) return fail("invalid_value");
  if (file.size > LOGO_MAX_BYTES) return fail("logo_too_large");
  const ext = LOGO_TYPES[file.type];
  if (!ext) return fail("invalid_logo_type");
  const path = `${shell.ctx.organisation.id}/${crypto.randomUUID()}.${ext}`;
  const db = await supabaseServer();
  const up = await db.storage.from("brand").upload(path, file, { contentType: file.type, upsert: false, cacheControl: "31536000" });
  if (up.error) return fail("upload_failed");
  const r = await rpc<{ replaced_path: string | null }>("save_location_logo", { p_client_event_id: crypto.randomUUID(), p_location_id: locationId, p_storage_path: path });
  if (!r.ok) { await db.storage.from("brand").remove([path]); return fail(r.code); }
  if (r.data.replaced_path) await db.storage.from("brand").remove([r.data.replaced_path]);
  revalidatePath("/settings", "layout");
  return { ok: true, data: { path } };
}

/** Removes a location's logo; its TVs show the name only. */
export async function removeLocationLogoAction(locationId: string): Promise<Result<{ ok: true }>> {
  if (!uuid.safeParse(locationId).success) return fail("not_found");
  const r = await rpc<{ replaced_path: string | null }>("save_location_logo", { p_client_event_id: crypto.randomUUID(), p_location_id: locationId, p_storage_path: null });
  if (!r.ok) return fail(r.code);
  if (r.data.replaced_path) await (await supabaseServer()).storage.from("brand").remove([r.data.replaced_path]);
  revalidatePath("/settings", "layout");
  return { ok: true, data: { ok: true } };
}

/** Uploads the organisation's own logo (receipt head, D-0126), replacing the old file. */
export async function uploadOrganisationLogoAction(f: FormData): Promise<Result<{ path: string }>> {
  const shell = await loadShell();
  if (shell.kind !== "tenant") return fail("forbidden");
  const file = f.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("invalid_value");
  if (file.size > LOGO_MAX_BYTES) return fail("logo_too_large");
  const ext = LOGO_TYPES[file.type];
  if (!ext) return fail("invalid_logo_type");
  const path = `${shell.ctx.organisation.id}/${crypto.randomUUID()}.${ext}`;
  const db = await supabaseServer();
  const up = await db.storage.from("brand").upload(path, file, { contentType: file.type, upsert: false, cacheControl: "31536000" });
  if (up.error) return fail("upload_failed");
  const r = await rpc<{ replaced_path: string | null }>("save_organisation_logo", { p_client_event_id: crypto.randomUUID(), p_storage_path: path });
  if (!r.ok) { await db.storage.from("brand").remove([path]); return fail(r.code); }
  if (r.data.replaced_path) await db.storage.from("brand").remove([r.data.replaced_path]);
  revalidatePath("/settings", "layout");
  return { ok: true, data: { path } };
}

/** Removes the organisation's logo. */
export async function removeOrganisationLogoAction(): Promise<Result<{ ok: true }>> {
  const r = await rpc<{ replaced_path: string | null }>("save_organisation_logo", { p_client_event_id: crypto.randomUUID(), p_storage_path: null });
  if (!r.ok) return fail(r.code);
  if (r.data.replaced_path) await (await supabaseServer()).storage.from("brand").remove([r.data.replaced_path]);
  revalidatePath("/settings", "layout");
  return { ok: true, data: { ok: true } };
}
