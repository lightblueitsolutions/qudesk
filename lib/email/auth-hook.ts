import { createHmac, timingSafeEqual } from "node:crypto";
import type { StaffEmail } from "./send";

/**
 * Supabase Auth "Send Email" hook (D-0243): Supabase signs the request with the Standard
 * Webhooks scheme and QuDesk sends the email itself through Resend (lib/email/send.ts).
 * Pure functions only, so they are unit-tested without a network. Nothing here logs an
 * address, a code or a body.
 */

export type HookHeaders = { id: string | null; timestamp: string | null; signature: string | null };

/** Five minutes either side, as the Standard Webhooks reference libraries allow. */
const TOLERANCE_SECONDS = 5 * 60;

/**
 * Checks a Standard Webhooks signature. `secret` is the value Supabase shows when the hook is
 * created ("v1,whsec_<base64>"); the "v1," and "whsec_" prefixes are optional here.
 */
export function verifyHookSignature(secret: string, headers: HookHeaders, body: string, nowSeconds: number): boolean {
  const { id, timestamp, signature } = headers;
  if (!secret || !id || !timestamp || !signature) return false;
  if (!/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > TOLERANCE_SECONDS) return false;
  const key = Buffer.from(secret.replace(/^v1,/, "").replace(/^whsec_/, ""), "base64");
  if (key.length === 0) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  // The header may carry several space-separated "v1,<base64>" signatures (key rotation).
  for (const part of signature.split(" ")) {
    const [version, value] = part.split(",", 2);
    if (version !== "v1" || !value) continue;
    const given = Buffer.from(value, "base64");
    if (given.length === expected.length && timingSafeEqual(given, expected)) return true;
  }
  return false;
}

export type SendEmailHookPayload = {
  user?: { id?: string | null; email?: string | null; new_email?: string | null };
  email_data?: { token?: string | null; token_new?: string | null; email_action_type?: string | null };
};

/** Types whose code opens a sign-in of somebody who has an account: only those may go to a mobile (D-0444). */
export function signInCode(p: SendEmailHookPayload): { user: string; code: string } | null {
  const code = cleanCode(p.email_data?.token);
  return p.user?.id && code && ["magiclink", "email"].includes(p.email_data?.email_action_type ?? "") ? { user: p.user.id, code } : null;
}

const EXPIRY_LINE = "It expires in 10 minutes.";
const IGNORE_LINE = "If you did not ask for it, ignore this email. Nobody from QuDesk will ever ask you for this code.";
const NOTICE_LINE = "If this was not you, tell your administrator at once.";

function codeEmail(to: string, subject: string, lead: string, code: string): StaffEmail {
  const text = `${lead}\n\n${code}\n\n${EXPIRY_LINE}\n${IGNORE_LINE}\n\nQuDesk`;
  const html =
    `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#111;max-width:480px">` +
    `<p style="font-size:16px;margin:0 0 16px">${lead}</p>` +
    `<p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:0 0 16px">${code}</p>` +
    `<p style="font-size:14px;color:#555;margin:0 0 8px">${EXPIRY_LINE}</p>` +
    `<p style="font-size:14px;color:#555;margin:0 0 24px">${IGNORE_LINE}</p>` +
    `<p style="font-size:13px;color:#888;margin:0">QuDesk</p></div>`;
  return { to, subject, text, html };
}

function noticeEmail(to: string, subject: string, lead: string): StaffEmail {
  const text = `${lead}\n\n${NOTICE_LINE}\n\nQuDesk`;
  const html =
    `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#111;max-width:480px">` +
    `<p style="font-size:16px;margin:0 0 16px">${lead}</p>` +
    `<p style="font-size:14px;color:#555;margin:0 0 24px">${NOTICE_LINE}</p>` +
    `<p style="font-size:13px;color:#888;margin:0">QuDesk</p></div>`;
  return { to, subject, text, html };
}

/** A code is digits only; anything else (a link hash, an empty field) is never put in a mail. */
function cleanCode(value: string | null | undefined): string | null {
  const v = (value ?? "").trim();
  return /^\d{4,10}$/.test(v) ? v : null;
}

const NOTICES: Record<string, [string, string]> = {
  password_changed_notification: ["QuDesk: your password was changed", "The password of your QuDesk account was changed."],
  email_changed_notification: ["QuDesk: your email address was changed", "The email address of your QuDesk account was changed."],
  phone_changed_notification: ["QuDesk: your phone number was changed", "The phone number of your QuDesk account was changed."],
  identity_linked_notification: ["QuDesk: a sign-in method was added", "A new sign-in method was added to your QuDesk account."],
  identity_unlinked_notification: ["QuDesk: a sign-in method was removed", "A sign-in method was removed from your QuDesk account."],
  mfa_factor_enrolled_notification: ["QuDesk: two-factor method added", "A two-factor method was added to your QuDesk account."],
  mfa_factor_unenrolled_notification: ["QuDesk: two-factor method removed", "A two-factor method was removed from your QuDesk account."],
};

export type BuildResult = { ok: true; emails: StaffEmail[] } | { ok: false; reason: string };

/**
 * Turns one hook payload into the emails to send. Every code email carries the 6-digit code
 * only, never a link: mail scanners that open links used to spend the code (see D-0211).
 */
export function buildAuthEmails(payload: SendEmailHookPayload): BuildResult {
  const type = payload.email_data?.email_action_type ?? "";
  const email = (payload.user?.email ?? "").trim();
  const newEmail = (payload.user?.new_email ?? "").trim();
  const token = cleanCode(payload.email_data?.token);
  const tokenNew = cleanCode(payload.email_data?.token_new);

  switch (type) {
    case "magiclink":
    case "email":
    case "signup":
      if (!email || !token) return { ok: false, reason: "missing_fields" };
      return { ok: true, emails: [codeEmail(email, `QuDesk: your sign-in code ${token}`, "Your QuDesk sign-in code is:", token)] };
    case "reauthentication":
      if (!email || !token) return { ok: false, reason: "missing_fields" };
      return { ok: true, emails: [codeEmail(email, `QuDesk: your confirmation code ${token}`, "Your QuDesk confirmation code is:", token)] };
    case "invite":
      if (!email || !token) return { ok: false, reason: "missing_fields" };
      return { ok: true, emails: [codeEmail(email, `QuDesk: your first sign-in code ${token}`, "Your QuDesk account is ready. Your first sign-in code is:", token)] };
    case "recovery":
      if (!email || !token) return { ok: false, reason: "missing_fields" };
      return { ok: true, emails: [codeEmail(email, `QuDesk: your password reset code ${token}`, "Your QuDesk password reset code is:", token)] };
    case "email_change": {
      // Supabase's field names are reversed for backward compatibility: with Secure Email
      // Change on, `token` goes to the current address and `token_new` to the new one; with
      // it off there is one code, for the new address only.
      const subject = "QuDesk: confirm your email change";
      if (token && tokenNew && email && newEmail) {
        return {
          ok: true,
          emails: [
            codeEmail(email, subject, "To confirm the change of your QuDesk email address, enter this code:", token),
            codeEmail(newEmail, subject, "To confirm this new QuDesk email address, enter this code:", tokenNew),
          ],
        };
      }
      const only = token ?? tokenNew;
      const to = newEmail || email;
      if (!only || !to) return { ok: false, reason: "missing_fields" };
      return { ok: true, emails: [codeEmail(to, subject, "To confirm this new QuDesk email address, enter this code:", only)] };
    }
    default: {
      const notice = NOTICES[type];
      if (!notice) return { ok: false, reason: "unknown_type" };
      if (!email) return { ok: false, reason: "missing_fields" };
      return { ok: true, emails: [noticeEmail(email, notice[0], notice[1])] };
    }
  }
}
