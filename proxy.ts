import { NextResponse, type NextRequest } from "next/server";
import { checkSession } from "@/lib/auth/session-proxy";
import { CONSOLE_PATH, isConsoleHost } from "@/lib/console/host";

/**
 * Runs before every page request: sets the security headers (07 §3.11).
 * Then checks the session once (lib/auth/session-proxy.ts); pages do not check it again.
 *
 * CSP: scripts need this request's nonce; inline style attributes are allowed through
 * style-src-attr only (React style props), never inline <style> without the nonce.
 * frame-ancestors 'none' everywhere except /tv, which runs inside the QuDesk TV app, and
 * /print, which the counter screen loads in a hidden same-origin frame to print.
 */
export async function proxy(request: NextRequest) {
  // The Product Admin Console has its own address and nothing else is served there (v8.1 §24.1).
  // Its pages set their own headers and check their own session (lib/console/app.ts).
  const path = request.nextUrl.pathname;
  if (isConsoleHost(request.headers.get("host"))) {
    const inside = request.nextUrl.clone();
    inside.pathname = `${CONSOLE_PATH}${path === "/" ? "" : path}`;
    return NextResponse.rewrite(inside);
  }
  if (path === CONSOLE_PATH || path.startsWith(`${CONSOLE_PATH}/`)) return new NextResponse("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV === "development";
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const supabaseWs = supabase.replace(/^http(s?):/, "ws$1:");
  const isTv = request.nextUrl.pathname.startsWith("/tv");
  const isPrint = request.nextUrl.pathname.startsWith("/print/");
  // Only upgrade when served over HTTPS (always on Vercel); a local http server would break.
  const isHttps = (request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "")) === "https";

  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'nonce-${nonce}'${isDev ? " 'unsafe-inline'" : ""}`,
    "style-src-attr 'unsafe-inline'",
    `img-src 'self' blob: data: ${supabase}`.trim(),
    `media-src 'self' blob: data: ${supabase}`.trim(),
    "font-src 'self'",
    `connect-src 'self' ${supabase} ${supabaseWs}`.trim(),
    "frame-src 'self' https://challenges.cloudflare.com",
    // The front desk's offline service worker (06 §5), served from this origin only.
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    isTv || isPrint ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
    isHttps ? "upgrade-insecure-requests" : "",
  ].filter(Boolean).join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = await checkSession(request, NextResponse.next({ request: { headers: requestHeaders } }));
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  if (isPrint) response.headers.set("X-Frame-Options", "SAMEORIGIN");
  else if (!isTv) response.headers.set("X-Frame-Options", "DENY");
  return response;
}

export const config = {
  matcher: [
    // Everything on the console's address, files and prefetches included.
    { source: "/:path*", has: [{ type: "host", value: "product\\.admin\\.console\\..+" }] },
    {
      source: "/((?!api/monitoring|api/auth/send-email|_next/static|_next/image|brand/|voice/|tv.apk|favicon.ico|sw.js|manifest.webmanifest).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
