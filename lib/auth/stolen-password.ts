import "server-only";

import { createHash } from "node:crypto";
import { messageFor } from "@/lib/server/errors";

export const STOLEN_PASSWORD_TEXT = messageFor("stolen_password");

/**
 * Is this password on the public list of stolen ones (Have I Been Pwned, the list behind Supabase's own switch, which
 * no longer sees a password since D-0282)? Only the first five characters of its SHA-1 are sent; the list answers with
 * every print that starts so, and the comparison is made here. Out of reach: the password is accepted, since nobody
 * may be locked out by somebody else's server.
 */
export async function isStolen(password: string): Promise<boolean> {
  const print = createHash("sha1").update(password).digest("hex").toUpperCase();
  try {
    const answer = await fetch(`https://api.pwnedpasswords.com/range/${print.slice(0, 5)}`, {
      headers: { "Add-Padding": "true" }, cache: "no-store", signal: AbortSignal.timeout(2000),
    });
    if (!answer.ok) throw new Error(`status ${answer.status}`);
    return (await answer.text()).split("\n").some((line) => {
      const [rest, times] = line.trim().split(":");
      return rest === print.slice(5) && Number(times) > 0;
    });
  } catch (e) {
    console.error(`stolen-password list not reached: ${e instanceof Error ? e.message : "?"}`);
    return false;
  }
}
