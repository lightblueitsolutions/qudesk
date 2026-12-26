import { NextResponse } from "next/server";
import { buildAuthEmails, signInCode, verifyHookSignature, type SendEmailHookPayload } from "@/lib/email/auth-hook";
import { sendStaffEmail } from "@/lib/email/send";
import { kickOutbox } from "@/lib/jobs/auth";
import { serverRpcSecret, supabaseAnon } from "@/lib/supabase/server";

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

  const until = Date.now() + ANSWER_MS;
  const code = signInCode(payload);
  if (code && await byMobile(code)) {
    kickOutbox(true);
    return NextResponse.json({});
  }

  // Two of them when an address changes: at once, or the second would have what time the first left.
  for (const sent of await Promise.all(built.emails.map((email) => sendStaffEmail(email, until - Date.now())))) {
    if (!sent.ok) {
      console.error(`[auth-email] send failed type=${type} status=${sent.status} error=${sent.error}`);
      return hookError(502, "email_send_failed");
    }
  }
  return NextResponse.json({});
}

/** Supabase waits 5 seconds for the whole answer. Later it calls the code off, although it may be on its way. */
const ANSWER_MS = 4000;

/** Asked for by SMS or WhatsApp, to a confirmed number: the database puts it in the line of messages (D-0444). */
async function byMobile(c: { user: string; code: string }): Promise<boolean> {
  try {
    const { data } = await supabaseAnon().rpc("auth_code_deliver", { p_secret: serverRpcSecret(), p_user_id: c.user, p_code: c.code }).abortSignal(AbortSignal.timeout(1500));
    return data === "mobile";
  } catch {
    return false;
  }
}

/** Supabase shows `message` to the caller and treats any non-2xx as a failed send. */
function hookError(status: number, message: string) {
  return NextResponse.json({ error: { http_code: status, message } }, { status });
}

export const dynamic = "force-dynamic";
