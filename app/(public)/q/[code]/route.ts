import { NextResponse } from "next/server";
import { clientIp } from "@/lib/booking-link/server";
import { serverRpcSecret, supabaseAnon } from "@/lib/supabase/server";

/**
 * QR short link on prints (03 §13): counts the scan and redirects to the tenant's link. The
 * database checks the code's expiry and refuses an IP after 10 wrong codes in 15 minutes
 * (D-0196), so the call carries the server secret and the visitor's IP.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const { data } = await supabaseAnon().rpc("qr_open", { p_secret: serverRpcSecret(), p_code: code.slice(0, 16), p_ip: await clientIp() });
  if (typeof data !== "string" || !data.startsWith("https://")) return new NextResponse("Not found", { status: 404 });
  return NextResponse.redirect(data, 302);
}
