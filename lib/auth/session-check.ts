/**
 * The session answer used by the proxy (v6.1 §5.5, §13.3 A19).
 *
 * Full page loads and every non-GET request ask the database. In-app page reads (React
 * Server Component requests, which carry the `rsc` header) may reuse an "ok" answer for up
 * to 60 seconds, so a signed-out device can keep reading for at most a minute but can never
 * write: every write is also refused in the database (private.require_entity).
 */

/** second_step: signed in, but nothing opens until the second step is given (D-0287). */
export type SessionAnswer = "ok" | "revoked" | "idle" | "daily" | "second_step";

export const SESSION_CACHE_MS = 60_000;
const MAX_ENTRIES = 5_000;

const cache = new Map<string, number>();

/** True when this request may reuse a cached "ok" answer. */
export function mayUseCache(method: string, headers: Headers): boolean {
  return method === "GET" && headers.get("rsc") === "1";
}

export function cachedOk(sessionId: string, nowMs: number): boolean {
  const at = cache.get(sessionId);
  if (at === undefined) return false;
  if (nowMs - at > SESSION_CACHE_MS) {
    cache.delete(sessionId);
    return false;
  }
  return true;
}

export function rememberOk(sessionId: string, nowMs: number): void {
  if (cache.size >= MAX_ENTRIES) cache.clear();
  cache.set(sessionId, nowMs);
}

export function forget(sessionId: string): void {
  cache.delete(sessionId);
}

/** Approximate place from the host's IP headers (Vercel), e.g. "Kochi, KL, IN". */
export function placeFromHeaders(headers: Headers): string | null {
  const dec = (v: string | null) => {
    if (!v) return "";
    try {
      return decodeURIComponent(v).trim();
    } catch {
      return v.trim();
    }
  };
  const parts = [dec(headers.get("x-vercel-ip-city")), dec(headers.get("x-vercel-ip-country-region")), dec(headers.get("x-vercel-ip-country"))]
    .filter(Boolean);
  return parts.length ? parts.join(", ").slice(0, 120) : null;
}

export function ipFromHeaders(headers: Headers): string | null {
  const fwd = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (fwd || headers.get("x-real-ip") || "").slice(0, 64) || null;
}

/** A database that has not answered in this time is not going to. */
const ASK_TIMEOUT_MS = 5_000;
const ASK_AGAIN_MS = 250;

/**
 * Asks the database (server-secret function), and once more when the first call is lost.
 * Null: no answer. The caller then opens a page only for a device checked in the last minute
 * (D-0288).
 */
export async function askDatabase(...args: Parameters<typeof askOnce>): Promise<SessionAnswer | null> {
  const first = await askOnce(...args);
  if (first) return first;
  await new Promise((r) => setTimeout(r, ASK_AGAIN_MS));
  return askOnce(...args);
}

async function askOnce(
  url: string, key: string, secret: string,
  args: { sessionId: string; userId: string; userAgent: string | null; ip: string | null; place: string | null },
): Promise<SessionAnswer | null> {
  try {
    const res = await fetch(`${url}/rest/v1/rpc/auth_session_check`, {
      method: "POST",
      headers: { apikey: key, "content-type": "application/json" },
      body: JSON.stringify({
        p_secret: secret, p_session: args.sessionId, p_user: args.userId,
        p_user_agent: args.userAgent, p_ip: args.ip, p_place: args.place,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const v = (await res.json()) as unknown;
    return v === "ok" || v === "revoked" || v === "idle" || v === "daily" || v === "second_step" ? v : null;
  } catch {
    return null;
  }
}

/**
 * The `session_id` claim of an access token the server just received from Supabase (not
 * verified here: only used to name the session the server itself created). Null when absent.
 */
export function sessionIdOf(accessToken: string | null | undefined): string | null {
  const part = accessToken?.split(".")[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { session_id?: unknown };
    const id = typeof claims.session_id === "string" ? claims.session_id : "";
    return /^[0-9a-f-]{36}$/i.test(id) ? id : null;
  } catch {
    return null;
  }
}
