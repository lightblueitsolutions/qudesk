import { NextResponse, type NextRequest } from "next/server";
import { handleBody } from "@/lib/mcp/protocol";
import { NeedsSignIn, serverFor } from "@/lib/mcp/server";

/**
 * The one link (LBIT v6.1 §22.1): https://<product domain>/connect-ai, one MCP endpoint for
 * every tenant, Streamable HTTP, stateless, JSON answers.
 *
 * GET: Supabase's OAuth server sends the person's browser here with `authorization_id` (the
 * project's authorization path is /connect-ai); that goes on to the connect page (§22.2).
 * A person who opens the link in a browser lands on their AI Assistant page.
 * POST: the AI app's MCP messages, with its OAuth access token. Without a good token the
 * answer is 401 with the protected-resource document, so the app starts OAuth by itself.
 */
export const dynamic = "force-dynamic";

const VERSION = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "dev";

function unauthorized(req: NextRequest, error?: "invalid_token") {
  const meta = new URL("/.well-known/oauth-protected-resource/connect-ai", req.url).toString();
  return new NextResponse(JSON.stringify({ error: error ?? "unauthorized", error_description: "Sign in to QuDesk to connect." }), {
    status: 401,
    headers: {
      "content-type": "application/json",
      "www-authenticate": `Bearer resource_metadata="${meta}"${error ? `, error="${error}"` : ""}`,
      "cache-control": "no-store",
    },
  });
}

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

export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization") ?? "";
  const token = /^Bearer\s+([A-Za-z0-9._-]{20,4096})$/i.exec(auth)?.[1];
  if (!token) return unauthorized(req);
  let body: unknown;
  try {
    const text = await req.text();
    if (text.length > 256 * 1024) return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large" } }, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }
  try {
    const server = await serverFor(token, VERSION);
    const reply = await handleBody(server, body);
    if (reply === null) return new NextResponse(null, { status: 202 });
    return NextResponse.json(reply, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof NeedsSignIn) return unauthorized(req, "invalid_token");
    console.error("connect-ai failed");
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "Something went wrong. Try again." } }, { status: 500 });
  }
}

/** Stateless: there is no session to end. */
export async function DELETE() {
  return new NextResponse(null, { status: 405, headers: { allow: "POST" } });
}
