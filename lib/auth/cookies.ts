/** Cookie names and lifetimes used by sign-in (07 §3.2). */
export const IDLE_COOKIE = "qd_seen";
export const PENDING_COOKIE = "qd_pending";
export const DEVICE_COOKIE = "qd_device";
/** Tells one browser from another, for the notice of a sign-in from a new device (D-0445). It opens nothing. */
export const BROWSER_COOKIE = "qd_browser";
export const BROWSER_TTL_SECONDS = 400 * 24 * 60 * 60;
/** Where to go after signing in: only the AI connect page (v6.1 §22.2) uses it. */
export const NEXT_COOKIE = "qd_next";
export const NEXT_TTL_SECONDS = 15 * 60;

/** The AI connect page with its authorization id, or null for anything else. */
export function connectNext(pathname: string, search: string): string | null {
  return pathname === "/connect-ai/allow" && /^\?authorization_id=[A-Za-z0-9_-]{8,200}$/.test(search) ? `${pathname}${search}` : null;
}

/**
 * Outer bound only: signed out after 30 days without a request. The organisation's own
 * auto sign-out (1 hour to 30 days, default 8 hours; v6.1 §5.5) is applied by the database
 * session check in the proxy.
 */
export const IDLE_LIMIT_SECONDS = 30 * 24 * 60 * 60;
/** The idle cookie is re-signed at most once a minute. */
export const IDLE_REFRESH_SECONDS = 60;
/** A pending one-time-code step lasts as long as the code (10 minutes). */
export const PENDING_TTL_SECONDS = 10 * 60;

export const secureCookie = (maxAge: number) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge,
});

/** Paths reachable without a session. */
export function isPublicPath(pathname: string): boolean {
  return (
    pathname === "/sign-in" ||
    // Invite links (D-0149): the person has no password yet.
    pathname.startsWith("/invite/") ||
    pathname.startsWith("/sign-in/") ||
    pathname.startsWith("/api/version") ||
    pathname.startsWith("/api/jobs/") ||
    // Replies of visitors, handed on by the SMS or WhatsApp company: a secret address for each connection (D-0443).
    pathname.startsWith("/api/replies/") ||
    pathname.startsWith("/tv") ||
    // The TV page's only door to the database; a TV has no session, only its device secret (D-0114).
    pathname === "/api/tv" ||
    pathname.startsWith("/b/") ||
    pathname.startsWith("/q/") ||
    pathname === "/suspended" ||
    // The page a front desk keeps for a time without internet: the same for everybody, nobody's data in it (D-0347).
    pathname === "/offline-desk" ||
    // The AI connector endpoint (v6.1 §22.1): AI apps call it with their own bearer token,
    // and its OAuth discovery documents are public by design.
    pathname === "/connect-ai" ||
    pathname.startsWith("/.well-known/oauth-")
  );
}
