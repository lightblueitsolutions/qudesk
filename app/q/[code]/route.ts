import { NextResponse } from "next/server";
import { supabaseAnon } from "@/lib/supabase/server";

/** QR short link on prints (03 §13): counts the scan and redirects to the tenant's link. */
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^[a-z0-9]{8}$/.test(code)) return new NextResponse("Not found", { status: 404 });
  const { data } = await supabaseAnon().rpc("qr_open", { p_code: code });
  if (typeof data !== "string" || !data.startsWith("https://")) return new NextResponse("Not found", { status: 404 });
  return NextResponse.redirect(data, 302);
}
