import "server-only";

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * Encrypts small secrets: the authenticator key before it reaches the database (D-0198), and
 * the waiting step of a sign-in before it reaches the browser (D-0283, under its own label).
 * AES-256-GCM with a key derived from SERVER_RPC_SECRET (HKDF-SHA256, own label). Format
 * "v1.<iv>.<ciphertext+tag>" in base64url. Rotating SERVER_RPC_SECRET means users set up
 * their authenticator again (runbook).
 */
type Label = "authenticator-secret-v1" | "waiting-step-v1";
const keyOf = (secret: string, label: Label) => Buffer.from(hkdfSync("sha256", secret, "qudesk", label, 32));

export function seal(plain: string, secret: string, label: Label = "authenticator-secret-v1"): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", keyOf(secret, label), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final(), c.getAuthTag()]);
  return `v1.${iv.toString("base64url")}.${body.toString("base64url")}`;
}

export function unseal(sealed: string, secret: string, label: Label = "authenticator-secret-v1"): string | null {
  const [v, ivText, bodyText] = sealed.split(".");
  if (v !== "v1" || !ivText || !bodyText) return null;
  try {
    const body = Buffer.from(bodyText, "base64url");
    const d = createDecipheriv("aes-256-gcm", keyOf(secret, label), Buffer.from(ivText, "base64url"));
    d.setAuthTag(body.subarray(body.length - 16));
    return Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}
