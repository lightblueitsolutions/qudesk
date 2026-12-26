import { after, NextResponse, type NextRequest } from "next/server";
import { handleMcp } from "@/lib/mcp/protocol";
import { NeedsSignIn, recordRefusal, report, serverFor } from "@/lib/mcp/server";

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

/**
 * The protocol asks for a look at Origin, against web pages that use the browser of somebody who is signed in. That can't
 * happen here: no cookie counts, only the token in the message, and no other site may read the answer. So any https site
 * passes, because nobody can list the AI apps to come (D-0423).
 */
function strangeOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  return origin !== null && origin !== req.nextUrl.origin && !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin);
}

const failed = (status: number, code: number, message: string) =>
  NextResponse.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status, headers: { "cache-control": "no-store" } });

export async function POST(req: NextRequest) {
  if (strangeOrigin(req)) return failed(403, -32600, "Origin not allowed");
  const auth = req.headers.get("authorization") ?? "";
  const token = /^Bearer\s+([A-Za-z0-9._-]{20,4096})$/i.exec(auth)?.[1];
  if (!token) return unauthorized(req);
  let body: unknown;
  try {
    const text = await req.text();
    if (text.length > 256 * 1024) return failed(413, -32600, "Request too large");
    body = JSON.parse(text);
  } catch {
    return failed(400, -32700, "Parse error");
  }
  try {
    const h = req.headers;
    const answer = await handleMcp(await serverFor(token, VERSION), body,
      { version: h.get("mcp-protocol-version"), method: h.get("mcp-method"), name: h.get("mcp-name") });
    if (!answer.body) return new NextResponse(null, { status: answer.status });
    return NextResponse.json(answer.body, { status: answer.status, headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof NeedsSignIn) {
      after(() => recordRefusal(token));
      return unauthorized(req, "invalid_token");
    }
    report(e instanceof Error ? e.message.slice(0, 200) : "failed");
    return failed(500, -32603, "Something went wrong. Try again.");
  }
}

/** Stateless: there is no session to end. */
export async function DELETE() {
  return new NextResponse(null, { status: 405, headers: { allow: "POST" } });
}
