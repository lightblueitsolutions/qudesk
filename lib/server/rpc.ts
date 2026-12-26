import "server-only";

import { isTrouble } from "@/lib/server/trouble";
import { supabaseServer } from "@/lib/supabase/server";
import { withOneRetry } from "./retry";

export type RpcResult<T> = { ok: true; data: T } | { ok: false; code: string };

/**
 * Calls one database function as the signed-in user. Errors raised as `QD:<code>`
 * come back as `{ ok: false, code }`; anything else is logged without arguments
 * (they can hold personal data) and reported as `unreachable` when the database did not
 * answer (D-0288), else as `unexpected`.
 */
export async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<RpcResult<T>> {
  const supabase = await supabaseServer();
  const { data, error, status } = await withOneRetry(() => supabase.rpc(fn, args));
  if (!error) return { ok: true, data: data as T };
  const m = /^QD:([a-z_]+)/.exec(error.message ?? "");
  if (m) return { ok: false, code: m[1]! };
  console.error(`rpc ${fn} failed: ${error.code ?? "?"}`);
  return { ok: false, code: isTrouble(error, status) ? "unreachable" : "unexpected" };
}
