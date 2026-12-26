import { createHash, createHmac } from "node:crypto";

/**
 * Proof that a call with an AI app's token was made by QuDesk's own server (D-0281).
 *
 * The database refuses an AI token without it, so a token that leaves the AI app, or an app
 * that calls the database service itself, gets nothing. It names the token it was made for
 * and the time, and counts for five minutes (`private.ai_proof_ok`).
 */
export const AI_PROOF_HEADER = "x-qd-proof";

export function aiProof(accessToken: string, secret: string, nowMs = Date.now()): string {
  let c: { sub?: unknown; session_id?: unknown; client_id?: unknown } = {};
  try {
    c = JSON.parse(Buffer.from(accessToken.split(".")[1] ?? "", "base64url").toString("utf8")) as typeof c;
  } catch {
    // Not a token: the proof names nobody and the database refuses it.
  }
  const at = Math.floor(nowMs / 1000);
  const key = createHash("sha256").update(secret).digest("hex");
  return `${at}.${createHmac("sha256", key).update([at, c.sub, c.session_id, c.client_id].map(String).join(".")).digest("hex")}`;
}
