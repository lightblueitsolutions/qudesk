import type { Ctx } from "./context";
import type { Html } from "./html";
import { page } from "./page";

export const SESSION_COOKIE = "__Host-qd_console";
export const STEP_COOKIE = "__Host-qd_console_step";
const cookie = (name: string, value: string, seconds: number) => `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${seconds}`;
/** The database ends a session after 8 hours; the cookie never outlives it. */
export const sessionCookie = (token: string | null) => cookie(SESSION_COOKIE, token ?? "", token ? 8 * 3600 : 0);
export const stepCookie = (token: string | null) => cookie(STEP_COOKIE, token ?? "", token ? 30 * 60 : 0);

export function headersFor(nonce: string): Headers {
  return new Headers({
    "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Cross-Origin-Opener-Policy": "same-origin",
  });
}

export function show(c: Ctx, title: string, body: Html, o: { status?: number; cookies?: string[] } = {}): Response {
  const headers = headersFor(c.nonce);
  headers.set("Content-Type", "text/html; charset=utf-8");
  for (const v of o.cookies ?? []) headers.append("Set-Cookie", v);
  return new Response(page(c, title, body), { status: o.status ?? 200, headers });
}

export function go(c: Ctx, to: string, cookies: string[] = []): Response {
  const headers = headersFor(c.nonce);
  headers.set("Location", to); // words-ok: a header of the web
  for (const v of cookies) headers.append("Set-Cookie", v);
  return new Response(null, { status: 303, headers });
}
