import { NextResponse, type NextRequest } from "next/server";
import { supabaseEnv } from "@/lib/supabase/env";

/**
 * OAuth protected-resource metadata for the AI connector endpoint (RFC 9728; LBIT v6.1
 * §22.1). Tells an AI app that /connect-ai is signed in through this project's Supabase
 * OAuth 2.1 server (PKCE, dynamic client registration).
 */
export function GET(req: NextRequest) {
  const { url } = supabaseEnv();
  return NextResponse.json({
    resource: new URL("/connect-ai", req.url).toString(),
    authorization_servers: [`${url.replace(/\/$/, "")}/auth/v1`],
    bearer_methods_supported: ["header"],
    resource_name: "QuDesk",
  }, { headers: { "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" } });
}
