import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { sendStaffEmail } from "@/lib/email/send";

/**
 * TEMPORARY one-off check that the app's own Resend key works. Answers only on a preview
 * deployment, and only to a caller holding the token whose SHA-256 is in the preview env
 * TEST_EMAIL_TOKEN_SHA256. Removed before this branch merges.
 */
const Body = z.object({ token: z.string().length(64), to: z.email() });

export async function POST(request: Request) {
  const expected = process.env.TEST_EMAIL_TOKEN_SHA256;
  if (process.env.VERCEL_ENV !== "preview" || !expected) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const given = createHash("sha256").update(parsed.data.token).digest();
  const want = Buffer.from(expected, "hex");
  if (want.length !== given.length || !timingSafeEqual(given, want)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const r = await sendStaffEmail({
    to: parsed.data.to,
    subject: "QuDesk test email",
    text: "This is a test email from QuDesk, sent with the app's own email key. No action is needed.",
  });
  return NextResponse.json(r, { status: r.ok ? 200 : 502 });
}

export const dynamic = "force-dynamic";
