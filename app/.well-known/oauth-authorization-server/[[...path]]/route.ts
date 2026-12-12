import { NextResponse } from "next/server";
import { supabaseEnv } from "@/lib/supabase/env";

/**
 * Older MCP clients look for the authorization server's metadata on the endpoint's own
 * origin. This hands them Supabase's document unchanged (LBIT v6.1 §22.1).
 */
export async function GET() {
  const { url } = supabaseEnv();
  const res = await fetch(`${url.replace(/\/$/, "")}/.well-known/oauth-authorization-server/auth/v1`, { next: { revalidate: 3600 } });
  if (!res.ok) return new NextResponse(null, { status: 502 });
  return NextResponse.json(await res.json(), { headers: { "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" } });
}
