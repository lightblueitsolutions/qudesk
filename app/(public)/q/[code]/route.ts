import { NextResponse } from "next/server";
import { clientIp } from "@/lib/booking-link/server";
import { barePage, isTrouble, RETRY_SECONDS, TROUBLE_TITLE } from "@/lib/server/trouble";
import { serverRpcSecret, supabaseAnon } from "@/lib/supabase/server";

const page = (status: number, html: string) =>
  new NextResponse(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

/**
 * QR short link on prints (03 §13): counts the scan and redirects to the tenant's link. The
 * database checks the code's expiry and refuses an IP after 10 wrong codes in 15 minutes
 * (D-0196), so the call carries the server secret and the visitor's IP. Whoever scans it always gets a
 * page they can read (D-0312).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const { data, error, status } = await supabaseAnon().rpc("qr_open", { p_secret: serverRpcSecret(), p_code: code.slice(0, 64), p_ip: await clientIp() });
  if (isTrouble(error, status)) {
    return page(503, barePage({ title: TROUBLE_TITLE, text: `This page opens again by itself: it tries every ${RETRY_SECONDS} seconds.`, retry: true }));
  }
  if (typeof data !== "string" || !data.startsWith("https://")) {
    return page(404, barePage({ title: "This code does not work any more", text: "It may be too old, or it was not read well. Scan it once more, or ask the staff for help." }));
  }
  return NextResponse.redirect(data, 302);
}
