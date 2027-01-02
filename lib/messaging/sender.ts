import "server-only";

import { setTimeout as sleep } from "node:timers/promises";
import { serverRpcSecret, supabaseAnon } from "@/lib/supabase/server";
import { adapterFor, type MessagingAdapter } from "./adapter";
import type { OutboxRow } from "./compose";
import { openKeys } from "./crypto";
import { drainOutbox } from "./drain";

/**
 * The outbox sender with the live database and providers. Tries again are the database's
 * (after 1 and 5 minutes). Logs carry kinds and ids only, never a number or a name.
 */
export async function runOutbox(): Promise<{ sent: number; failed: number }> {
  const db = supabaseAnon();
  const secret = serverRpcSecret();
  return drainOutbox({
    take: async (limit) => {
      const { data, error } = await db.rpc("outbox_take", { p_secret: secret, p_limit: limit });
      if (error) console.error(`outbox_take failed: ${error.code ?? "?"}`);
      return error ? null : ((data ?? []) as OutboxRow[]);
    },
    adapter: loadAdapter,
    report: async (r) => {
      const { error } = await db.rpc("outbox_done", {
        p_secret: secret, p_id: r.id, p_ok: r.ok, p_provider_message_id: r.providerId, p_error: r.error, p_retry: r.retry, p_attempt: r.attempt,
      });
      return !error;
    },
    warn: (text) => console.warn(text),
    now: () => Date.now(),
    wait: (ms) => sleep(ms),
  });
}

async function loadAdapter(entityId: string, channel: string): Promise<MessagingAdapter | null> {
  const { data } = await supabaseAnon().rpc("messaging_keys", { p_secret: serverRpcSecret(), p_entity: entityId, p_channel: channel });
  const c = data as { provider: string; encrypted_keys: string; sender_id: string | null } | null;
  if (!c) return null;
  try {
    return adapterFor(c.provider, openKeys(c.encrypted_keys), c.sender_id);
  } catch {
    console.error(`messaging keys unreadable for ${channel}`);
    return null;
  }
}
