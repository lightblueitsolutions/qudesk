import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { hashPassword } from "@/lib/auth/hash-password";
import { unseal } from "@/lib/auth/seal";
import { verifyTotp } from "@/lib/auth/totp";
import type { Ctx } from "./context";

export const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
/** The value of a cookie; the database keeps only its hash. */
export const newToken = () => randomBytes(32).toString("base64url");
export const newEmailCode = () => String(randomInt(1_000_000)).padStart(6, "0");

const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
export const newBackupCodes = () => Array.from({ length: 10 }, () => Array.from({ length: 10 }, () => LETTERS[randomInt(LETTERS.length)]).join(""));

/** Exact and in constant time: a capital is not a small letter (§24.3). */
export const same = (a: string, b: string) => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));

const NOBODY = hashPassword(newToken());
/** Takes the same time for an address nobody has. */
export async function passwordRight(typed: string, hash: string | null): Promise<boolean> {
  const right = await bcrypt.compare(typed.slice(0, 200), hash ?? (await NOBODY));
  return right && hash !== null;
}

/** What somebody typed for the second step: the authenticator's step it belongs to, or the hash of a backup code. */
export function readStep(c: Ctx, typed: string, l: { totp_enc: string; last_step: number }): { p_step: number | null; p_backup_hash: string | null } {
  const clean = typed.replace(/[\s-]/g, "").toLowerCase();
  if (/^\d{6}$/.test(clean)) {
    const key = unseal(l.totp_enc, c.deps.secret);
    return { p_step: key ? verifyTotp(key, clean, c.deps.now(), Number(l.last_step)) : null, p_backup_hash: null };
  }
  return { p_step: null, p_backup_hash: clean.length === 10 ? sha256(clean) : null };
}

export const PASSWORD_HINT = "12 characters or more, with letters and digits. Use one that you use nowhere else.";
export const passwordGood = (v: string) => [...v].length >= 12 && Buffer.byteLength(v) <= 72 && /[A-Za-z]/.test(v) && /\d/.test(v);
