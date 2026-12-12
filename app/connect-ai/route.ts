import { NextResponse, type NextRequest } from "next/server";

/**
 * The one link (LBIT v6.1 §22.1): https://<product domain>/connect-ai.
 *
 * Supabase's OAuth server sends the person's browser here with `authorization_id` (the
 * project's authorization path is /connect-ai); that goes on to the connect page. A person
 * who opens the link in a browser lands on their AI Assistant page. The MCP endpoint itself
 * (POST, Streamable HTTP) is added by §22.3.
 */
export async function GET(req: NextRequest) {
  const aid = req.nextUrl.searchParams.get("authorization_id");
  if (aid && /^[A-Za-z0-9_-]{8,200}$/.test(aid)) {
    return NextResponse.redirect(new URL(`/connect-ai/allow?authorization_id=${aid}`, req.url));
  }
  if ((req.headers.get("accept") ?? "").includes("text/html")) {
    return NextResponse.redirect(new URL("/profile/ai-assistant", req.url));
  }
  return new NextResponse(null, { status: 405, headers: { allow: "POST" } });
}
