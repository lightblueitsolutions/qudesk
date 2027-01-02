import "server-only";

import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { serverRpcSecret, supabaseAnon } from "@/lib/supabase/server";

/**
 * Sends one email to a staff member through Resend's REST API with the app's own key
 * (Vercel env RESEND_API_KEY, sensitive). Staff only: QuDesk never emails visitors
 * (non-negotiable 9). Nothing here logs the address, the subject or the body.
 */
export type StaffEmail = { to: string; subject: string; text: string; html?: string; /** Resend sends one email per key within 24 hours. */ idempotencyKey?: string };
export type SendResult = { ok: true; id: string } | { ok: false; status: number; error: string };

/** Can this app send email at all? */
export const emailReady = () => !!process.env.RESEND_API_KEY && !!process.env.EMAIL_FROM;

/** RESEND_BASE_URL (the name Resend's own library uses) points the browser tests at a mailbox of their own. */
const resendUrl = () => `${process.env.RESEND_BASE_URL || "https://api.resend.com"}/emails`;

/**
 * A send that fails because of the network or the email company is tried once more, with the same key, so it can't arrive
 * twice (standard §11.6). Every one that went is counted, for the warning of P21, after the answer.
 * within: the time the caller has for all of it.
 */
export async function sendStaffEmail(email: StaffEmail, within?: number): Promise<SendResult> {
  const mail = { ...email, idempotencyKey: email.idempotencyKey ?? randomUUID() };
  const since = Date.now();
  const left = () => (within === undefined ? 15_000 : within - (Date.now() - since));
  let sent = await attempt(mail, left());
  // Not after a long silence: whoever waits for this email has given up by then.
  if (!sent.ok && sent.error !== "email_not_configured" && (sent.status === 0 || sent.status === 429 || sent.status >= 500) && Date.now() - since < 5000 && left() > 1000) {
    await new Promise((r) => setTimeout(r, 400));
    sent = await attempt(mail, left());
  }
  if (sent.ok) {
    try { after(count); } catch { await count(); } // not in a request: count at once
  }
  return sent;
}

async function count(): Promise<void> {
  try { await supabaseAnon().rpc("staff_email_sent", { p_secret: serverRpcSecret() }).abortSignal(AbortSignal.timeout(2000)); } catch { /* The email is out; only the count misses one. */ }
}

async function attempt(email: StaffEmail, ms: number): Promise<SendResult> {
  try { return await post(email, ms); } catch { return { ok: false, status: 0, error: "no_answer" }; }
}

async function post(email: StaffEmail, ms: number): Promise<SendResult> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) return { ok: false, status: 0, error: "email_not_configured" };
  const res = await fetch(resendUrl(), {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...(email.idempotencyKey ? { "idempotency-key": email.idempotencyKey } : {}) },
    body: JSON.stringify({ from, to: [email.to], subject: email.subject, text: email.text, html: email.html }),
    cache: "no-store",
    signal: AbortSignal.timeout(Math.max(1, ms)),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; name?: string; message?: string };
  if (res.ok && body.id) return { ok: true, id: body.id };
  // This key was used already, with a text that changed since: the email is out.
  if (email.idempotencyKey && body.name === "invalid_idempotent_request") return { ok: true, id: email.idempotencyKey };
  return { ok: false, status: res.status, error: body.name ?? "send_failed" };
}
