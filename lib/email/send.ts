import "server-only";

/**
 * Sends one email to a staff member through Resend's REST API with the app's own key
 * (Vercel env RESEND_API_KEY, sensitive). Staff only: QuDesk never emails visitors
 * (non-negotiable 9). Nothing here logs the address, the subject or the body.
 */
export type StaffEmail = { to: string; subject: string; text: string; html?: string; /** Resend sends one email per key within 24 hours. */ idempotencyKey?: string };
export type SendResult = { ok: true; id: string } | { ok: false; status: number; error: string };

const RESEND_URL = "https://api.resend.com/emails";

export async function sendStaffEmail(email: StaffEmail): Promise<SendResult> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) return { ok: false, status: 0, error: "email_not_configured" };
  const res = await fetch(RESEND_URL, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...(email.idempotencyKey ? { "idempotency-key": email.idempotencyKey } : {}) },
    body: JSON.stringify({ from, to: [email.to], subject: email.subject, text: email.text, html: email.html }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; name?: string; message?: string };
  if (res.ok && body.id) return { ok: true, id: body.id };
  // This key was used already, with a text that changed since: the email is out.
  if (email.idempotencyKey && body.name === "invalid_idempotent_request") return { ok: true, id: email.idempotencyKey };
  return { ok: false, status: res.status, error: body.name ?? "send_failed" };
}
