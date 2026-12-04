import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { IDLE_COOKIE, IDLE_LIMIT_SECONDS, IDLE_REFRESH_SECONDS, isPublicPath, secureCookie } from "./cookies";
import { sign, unsign } from "./signed";

/**
 * The one session check per request (07 §3.2): refreshes the Supabase session cookie,
 * verifies the token, enforces the 8-hour idle sign-out, and redirects signed-out
 * visitors to sign-in. Page code does not check the session again.
 */
export async function checkSession(request: NextRequest, response: NextResponse): Promise<NextResponse> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const secret = process.env.SERVER_RPC_SECRET;
  const path = request.nextUrl.pathname;
  if (!url || !key || !secret) return response; // local preview without Supabase

  const out = response;
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const c of list) request.cookies.set(c.name, c.value);
        for (const c of list) out.cookies.set(c.name, c.value, c.options);
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  const signedIn = !!data?.claims?.sub;
  const now = Math.floor(Date.now() / 1000);

  if (signedIn) {
    const seen = Number(await unsign(request.cookies.get(IDLE_COOKIE)?.value, secret));
    if (!seen || now - seen > IDLE_LIMIT_SECONDS) {
      await supabase.auth.signOut({ scope: "local" });
      const to = NextResponse.redirect(new URL("/sign-in?reason=idle", request.url));
      for (const c of out.cookies.getAll()) to.cookies.set(c);
      for (const c of request.cookies.getAll()) if (c.name.startsWith("sb-")) to.cookies.delete(c.name);
      to.cookies.delete(IDLE_COOKIE);
      return to;
    }
    if (now - seen > IDLE_REFRESH_SECONDS) out.cookies.set(IDLE_COOKIE, await sign(String(now), secret), secureCookie(IDLE_LIMIT_SECONDS));
    if (path === "/sign-in") {
      const to = NextResponse.redirect(new URL("/", request.url));
      for (const c of out.cookies.getAll()) to.cookies.set(c);
      return to;
    }
    return out;
  }

  if (!isPublicPath(path)) {
    const to = NextResponse.redirect(new URL("/sign-in", request.url));
    for (const c of out.cookies.getAll()) to.cookies.set(c);
    return to;
  }
  return out;
}
