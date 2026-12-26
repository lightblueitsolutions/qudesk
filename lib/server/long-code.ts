import "server-only";

import { createHash, randomBytes } from "node:crypto";

export const sha256Hex = (code: string) => createHash("sha256").update(code).digest("hex");

/** The code of a link (standard §1.6): 32 random bytes. Only its SHA-256 goes to the database. */
export function newLongCode(): { code: string; hash: string } {
  const code = randomBytes(32).toString("base64url");
  return { code, hash: sha256Hex(code) };
}
