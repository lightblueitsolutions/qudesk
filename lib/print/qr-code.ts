import "server-only";

import { createHmac, hkdfSync } from "node:crypto";
import { sha256Hex } from "@/lib/server/long-code";
import { serverRpcSecret, supabaseAnon } from "@/lib/supabase/server";
import { qrSvg } from "./qr";

const known = new Set<string>();

/** The code behind a branch's printed QR for one month, and the end of its life: the last day of the next month. */
export function qrCodeOf(locationId: string, secret: string, now: Date): { code: string; expiresAt: string } {
  const month = now.toISOString().slice(0, 7);
  const key = Buffer.from(hkdfSync("sha256", secret, "qudesk", "print-qr", 32));
  return {
    code: createHmac("sha256", key).update(`${locationId}:${month}`).digest("base64url"),
    expiresAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 2, 1)).toISOString(),
  };
}

/**
 * The QR of a print (03 §13, D-0383, D-0482). The long code comes from the server's own secret, so every print of a month
 * carries the same one and no table holds it. `qr_code` only says that prints of this location carry one. A print must
 * never wait or fail for it: without an answer it goes out without a QR.
 */
export async function printQr(host: string | null, d: { location_id?: string; qr_code: string | null }): Promise<string | null> {
  if (!d.qr_code || !d.location_id || !host) return null;
  const long = qrCodeOf(d.location_id, serverRpcSecret(), new Date());
  if (!known.has(long.code)) {
    const { data } = await supabaseAnon().rpc("qr_register", { p_secret: serverRpcSecret(), p_location_id: d.location_id, p_code_hash: sha256Hex(long.code), p_expires_at: long.expiresAt });
    if (data !== true) return null;
    known.add(long.code);
  }
  return qrSvg(`https://${host}/q/${long.code}`);
}
