import "server-only";

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Provider keys are stored as AES-256-GCM ciphertext (03 §14: "stored encrypted
 * server-side, never sent to the browser"). The 32-byte key lives only in the host's
 * environment as MESSAGING_KEYS_SECRET (base64); the database never sees it.
 */
export function messagingKey(): Buffer {
  const raw = process.env.MESSAGING_KEYS_SECRET;
  const k = raw ? Buffer.from(raw, "base64") : null;
  if (!k || k.length !== 32) throw new Error("messaging_key_missing");
  return k;
}

export function hasMessagingKey(): boolean {
  try {
    messagingKey();
    return true;
  } catch {
    return false;
  }
}

/** v1.<iv>.<tag>.<ciphertext>, each base64url. */
export function sealKeys(value: Record<string, string>, k: Buffer = messagingKey()): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

export function openKeys(sealed: string, k: Buffer = messagingKey()): Record<string, string> {
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !body) throw new Error("messaging_key_format");
  const d = createDecipheriv("aes-256-gcm", k, Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  const text = Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
  return JSON.parse(text) as Record<string, string>;
}

/** The last four characters, for the masked display after saving. */
export function keyHint(secret: string): string {
  const s = secret.trim();
  return s.length <= 4 ? "••••" : `••••${s.slice(-4)}`;
}
