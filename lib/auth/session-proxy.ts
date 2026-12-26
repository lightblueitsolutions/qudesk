import { isAuthRetryableFetchError } from "@supabase/auth-js";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { connectNext, IDLE_COOKIE, IDLE_LIMIT_SECONDS, IDLE_REFRESH_SECONDS, isPublicPath, NEXT_COOKIE, NEXT_TTL_SECONDS, secureCookie } from "./cookies";
import { askDatabase, cachedOk, forget, ipFromHeaders, mayUseCache, placeFromHeaders, rememberOk } from "./session-check";
import { sign, unsign } from "./signed";
import { fetchThatGivesUp, RETRY_SECONDS, troublePage } from "@/lib/server/trouble";

/**
 * The one session check per request (07 §3.2): refreshes the Supabase session cookie,
 * verifies the token, checks the session row in the database (v6.1 §5.5: signed out by a
 * Super Admin, by the user, or by the organisation's auto sign-out), and redirects
 * signed-out visitors to sign-in. Page code does not check the session again.
 */
export async function checkSession(request: NextRequest, response: NextResponse): Promise<NextResponse> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const secret = process.env.SERVER_RPC_SECRET;
  const path = request.nextUrl.pathname;
  if (!url || !key || !secret) return response; // local preview without Supabase

  const out = response;
  const door = fetchThatGivesUp();
  const supabase = createServerClient(url, key, {
    global: { fetch: door.fetch },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const c of list) request.cookies.set(c.name, c.value);
        for (const c of list) out.cookies.set(c.name, c.value, c.options);
      },
    },
  });

  /** The database or the sign-in service does not answer: a clear page that tries again, never a sign-out (D-0288). */
  const trouble = () => {
    const to = new NextResponse(troublePage(), { status: 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "retry-after": String(RETRY_SECONDS) } });
    for (const c of out.cookies.getAll()) to.cookies.set(c);
    return to;
  };

  const answer = await Promise.race([supabase.auth.getClaims(), door.lost]);
  const data = answer?.data;
  const signedIn = !!data?.claims?.sub;
  if (!answer || (!signedIn && isAuthRetryableFetchError(answer.error))) return isPublicPath(path) ? out : trouble();
  const now = Math.floor(Date.now() / 1000);

  if (signedIn) {
    const seen = Number(await unsign(request.cookies.get(IDLE_COOKIE)?.value, secret));
    const sessionId = typeof data?.claims?.session_id === "string" ? data.claims.session_id : null;
    let secondStep = false;
    let ended = !seen || now - seen > IDLE_LIMIT_SECONDS;
    if (!ended && sessionId) {
      const nowMs = Date.now();
      if (!(mayUseCache(request.method, request.headers) && cachedOk(sessionId, nowMs))) {
        const answer = await askDatabase(url, key, secret, {
          sessionId, userId: String(data!.claims.sub),
          userAgent: request.headers.get("user-agent")?.slice(0, 300) ?? null,
          ip: ipFromHeaders(request.headers), place: placeFromHeaders(request.headers),
        });
        if (answer === "ok") rememberOk(sessionId, nowMs);
        else if (answer === "second_step") { forget(sessionId); secondStep = true; }
        else if (answer) {
          forget(sessionId);
          ended = true;
        } else if (!isPublicPath(path)) {
          // No answer. A device checked in the last minute may read on. A button press (server
          // action) goes through to say so in place: the database refuses what it does not know.
          const reading = request.method === "GET" || request.method === "HEAD";
          if (reading ? !cachedOk(sessionId, nowMs) : !request.headers.has("next-action")) return trouble();
        }
      }
    }
    if (ended) {
      await Promise.race([supabase.auth.signOut({ scope: "local" }), door.lost]);
      const to = NextResponse.redirect(new URL("/sign-in", request.url));
      for (const c of out.cookies.getAll()) to.cookies.set(c);
      for (const c of request.cookies.getAll()) if (c.name.startsWith("sb-")) to.cookies.delete(c.name);
      to.cookies.delete(IDLE_COOKIE);
      return to;
    }
    if (now - seen > IDLE_REFRESH_SECONDS) out.cookies.set(IDLE_COOKIE, await sign(String(now), secret), secureCookie(IDLE_LIMIT_SECONDS));
    // The desk's door may still sign out in this state; the database refuses it everything else.
    if (secondStep && path !== "/two-factor" && path !== "/api/desk" && !isPublicPath(path)) {
      const to = NextResponse.redirect(new URL("/two-factor", request.url));
      for (const c of out.cookies.getAll()) to.cookies.set(c);
      return to;
    }
    // Back to the AI connect page after signing in (§22.2), once.
    const next = path === "/" ? request.cookies.get(NEXT_COOKIE)?.value : undefined;
    const nextUrl = next ? new URL(next, request.url) : null;
    if (nextUrl && nextUrl.origin === request.nextUrl.origin && connectNext(nextUrl.pathname, nextUrl.search)) {
      const to = NextResponse.redirect(nextUrl);
      for (const c of out.cookies.getAll()) to.cookies.set(c);
      to.cookies.delete(NEXT_COOKIE);
      return to;
    }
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
    const next = connectNext(path, request.nextUrl.search);
    if (next) to.cookies.set(NEXT_COOKIE, next, secureCookie(NEXT_TTL_SECONDS));
    return to;
  }
  return out;
}
