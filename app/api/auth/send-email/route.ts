import { NextResponse } from "next/server";
import { buildAuthEmails, verifyHookSignature, type SendEmailHookPayload } from "@/lib/email/auth-hook";
import { sendStaffEmail } from "@/lib/email/send";

/**
 * Supabase Auth "Send Email" hook (D-0243). Supabase calls this instead of sending through
 * its own SMTP; QuDesk sends the code-only email through Resend with the app's own key.
 * The hook secret lives only in Vercel (SEND_EMAIL_HOOK_SECRET, sensitive) and in Supabase.
 * Logs carry the action type and outcome only: never an address, a code or a body.
 */
export async function POST(request: Request) {
  const secret = process.env.SEND_EMAIL_HOOK_SECRET ?? "";
  const body = await request.text();
  const ok = verifyHookSignature(
    secret,
    {
      id: request.headers.get("webhook-id"),
      timestamp: request.headers.get("webhook-timestamp"),
      signature: request.headers.get("webhook-signature"),
    },
    body,
    Math.floor(Date.now() / 1000),
  );
  if (!ok) return hookError(401, "invalid_signature");

  let payload: SendEmailHookPayload;
  try {
    payload = JSON.parse(body) as SendEmailHookPayload;
  } catch {
    return hookError(400, "invalid_payload");
  }

  const built = buildAuthEmails(payload);
  const type = payload.email_data?.email_action_type ?? "unknown";
  if (!built.ok) {
    console.error(`[auth-email] refused type=${type} reason=${built.reason}`);
    return hookError(400, built.reason);
  }

  for (const email of built.emails) {
    const sent = await sendStaffEmail(email);
    if (!sent.ok) {
      console.error(`[auth-email] send failed type=${type} status=${sent.status} error=${sent.error}`);
      return hookError(502, "email_send_failed");
    }
  }
  return NextResponse.json({});
}

/** Supabase shows `message` to the caller and treats any non-2xx as a failed send. */
function hookError(status: number, message: string) {
  return NextResponse.json({ error: { http_code: status, message } }, { status });
}

export const dynamic = "force-dynamic";
