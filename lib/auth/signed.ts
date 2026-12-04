/**
 * Small HMAC-signed values for cookies that must not be forged (idle timer, the pending
 * one-time-code step). Uses Web Crypto so it runs in the proxy and in server actions.
 * Key: SERVER_RPC_SECRET (server only).
 */
const enc = new TextEncoder();

async function key(secret: string) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

const b64url = (buf: ArrayBuffer | Uint8Array) =>
  Buffer.from(buf instanceof Uint8Array ? buf : new Uint8Array(buf)).toString("base64url");

export async function sign(value: string, secret: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await key(secret), enc.encode(value));
  return `${Buffer.from(value).toString("base64url")}.${b64url(sig)}`;
}

export async function unsign(signed: string | undefined, secret: string): Promise<string | null> {
  if (!signed) return null;
  const [v, s] = signed.split(".");
  if (!v || !s) return null;
  const value = Buffer.from(v, "base64url").toString();
  const ok = await crypto.subtle.verify("HMAC", await key(secret), Buffer.from(s, "base64url"), enc.encode(value));
  return ok ? value : null;
}

/** Signs a JSON payload that expires. */
export async function signPayload(payload: object, ttlSeconds: number, secret: string) {
  return sign(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds }), secret);
}

export async function readPayload<T>(signed: string | undefined, secret: string): Promise<T | null> {
  const raw = await unsign(signed, secret);
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as T & { exp: number };
    return p.exp > Date.now() / 1000 ? p : null;
  } catch {
    return null;
  }
}
