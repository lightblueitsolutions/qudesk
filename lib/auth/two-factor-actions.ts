"use server";

import { createHash, randomInt, randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { confirmAuthenticator } from "@/lib/auth/authenticator";
import { whoIsHere } from "@/lib/auth/second-factor";
import { seal } from "@/lib/auth/seal";
import { groupKey, newTotpSecret, otpauthUri } from "@/lib/auth/totp";
import { qrSvg } from "@/lib/print/qr";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";
import { serverRpcSecret } from "@/lib/supabase/server";
import type { ActionState } from "@/lib/admin/actions";

/**
 * Two-factor sign-in (v6.1 §5.7, D-0197..D-0200): own set-up in My profile, a role's
 * two-factor section, a user's switch and lock, and the reset for someone who lost access. Each change is
 * checked and audited by its database function.
 */

const uuid = z.uuid();
const cidOf = (f: FormData) => { const v = uuid.safeParse(f.get("cid")); return v.success ? v.data : randomUUID(); };

export interface AuthenticatorStart { key: string; qr: string; sealed: string }

/** A new authenticator secret to scan. Nothing is saved until one code is confirmed. */
export async function startAuthenticatorAction(): Promise<AuthenticatorStart | null> {
  const email = (await whoIsHere())?.email || "QuDesk";
  const key = newTotpSecret();
  return { key: groupKey(key), qr: qrSvg(otpauthUri(key, email), 4), sealed: seal(key, serverRpcSecret()) };
}

export async function confirmAuthenticatorAction(_: ActionState, f: FormData): Promise<ActionState> {
  const me = await whoIsHere();
  if (!me) return failWith("session_ended");
  const r = await confirmAuthenticator(me, String(f.get("sealed") ?? ""), String(f.get("code") ?? ""));
  if (!r.ok) return r;
  revalidatePath("/profile");
  return { ok: true, at: Date.now() };
}

export async function setMyTwoFactorAction(_: ActionState, f: FormData): Promise<ActionState> {
  const r = await rpc("set_my_two_factor", { p_client_event_id: cidOf(f), p_on: f.get("on") === "true" });
  if (!r.ok) return failWith(r.code);
  revalidatePath("/profile");
  return { ok: true, at: Date.now() };
}

const CODE_CHARS = "abcdefghjkmnpqrstuvwxyz23456789";

/** Ten new backup codes, shown once; only their hashes are stored. Cancels the old set. */
export async function newBackupCodesAction(): Promise<{ codes?: string[]; error?: string; code?: string }> {
  const codes = Array.from({ length: 10 }, () => Array.from({ length: 10 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join(""));
  const hashes = codes.map((c) => createHash("sha256").update(c).digest("hex"));
  const r = await rpc("new_my_backup_codes", { p_client_event_id: randomUUID(), p_hashes: hashes });
  if (!r.ok) return { error: (await failWith(r.code)).error, code: r.code };
  revalidatePath("/profile");
  return { codes };
}

const RoleTwoFactor = z.object({
  mode: z.enum(["off", "optional", "mandatory"]),
  methods: z.array(z.enum(["email", "app"])).min(1).max(2),
  remember_days: z.coerce.number().int().min(0).max(30),
  self_off: z.boolean(),
  grace_days: z.coerce.number().int().min(0).max(14),
});

export async function setRoleTwoFactorAction(_: ActionState, f: FormData): Promise<ActionState> {
  const id = uuid.safeParse(f.get("role_id"));
  const p = RoleTwoFactor.safeParse({
    mode: f.get("mode"), methods: f.getAll("methods").map(String), remember_days: f.get("remember_days"),
    self_off: f.get("self_off") === "on",
    grace_days: f.get("grace_days") ?? 7,
  });
  if (!id.success) return failWith("not_found");
  if (!p.success) return failWith(p.error.issues.some((i) => i.path[0] === "methods") ? "two_factor_needs_method" : "invalid_setting");
  const r = await rpc("set_role_two_factor", { p_client_event_id: cidOf(f), p_role_id: id.data, p: p.data });
  if (!r.ok) return failWith(r.code);
  revalidatePath("/settings/roles");
  return { ok: true, at: Date.now() };
}

export async function setUserTwoFactorAction(_: ActionState, f: FormData): Promise<ActionState> {
  const id = uuid.safeParse(f.get("user_id"));
  if (!id.success) return failWith("not_found");
  const r = await rpc("set_user_two_factor", { p_client_event_id: cidOf(f), p_user_id: id.data, p_on: f.get("two_factor_on") === "on", p_locked: f.get("two_factor_locked") === "on" });
  if (!r.ok) return failWith(r.code);
  revalidatePath("/settings/users");
  return { ok: true, at: Date.now() };
}

export async function resetUserTwoFactorAction(_: ActionState, f: FormData): Promise<ActionState> {
  const id = uuid.safeParse(f.get("user_id"));
  if (!id.success) return failWith("not_found");
  const r = await rpc("reset_user_two_factor", { p_client_event_id: cidOf(f), p_user_id: id.data, p_identity_checked: f.get("identity_checked") === "on" });
  if (!r.ok) return failWith(r.code);
  revalidatePath("/settings/users");
  return { ok: true, at: Date.now() };
}
