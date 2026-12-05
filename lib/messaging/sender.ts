import "server-only";

import { supabaseAnon, serverRpcSecret } from "@/lib/supabase/server";
import { adapterFor, type MessagingAdapter } from "./adapter";
import { composeMessage, type OutboxRow } from "./compose";
import { openKeys } from "./crypto";

/**
 * The outbox sender (06 §6): takes due rows, sends each through the organisation's own
 * connection, records the result. Retries are the database's (1, 5, 15 minutes). Logs
 * carry kinds and ids only, never a number or a name.
 */
export async function runOutbox(limit = 50): Promise<{ sent: number; failed: number }> {
  const db = supabaseAnon();
  const secret = serverRpcSecret();
  const { data, error } = await db.rpc("outbox_take", { p_secret: secret, p_limit: limit });
  if (error) {
    console.error(`outbox_take failed: ${error.code ?? "?"}`);
    return { sent: 0, failed: 0 };
  }
  const adapters = new Map<string, MessagingAdapter | null>();
  let sent = 0;
  let failed = 0;
  for (const row of (data ?? []) as OutboxRow[]) {
    const cacheKey = `${row.entity_id}:${row.channel}`;
    if (!adapters.has(cacheKey)) adapters.set(cacheKey, await loadAdapter(row.entity_id, row.channel));
    const adapter = adapters.get(cacheKey);
    let ok = false;
    let id: string | null = null;
    let err: string | null = "no_adapter";
    if (adapter) {
      const r = await adapter.send(composeMessage(row));
      ok = r.ok;
      id = r.ok ? r.id : null;
      err = r.ok ? null : r.error;
    }
    if (ok) sent++;
    else {
      failed++;
      console.warn(`outbox ${row.id} ${row.kind} not sent: ${err}`);
    }
    await db.rpc("outbox_done", { p_secret: secret, p_id: row.id, p_ok: ok, p_provider_message_id: id, p_error: err });
  }
  return { sent, failed };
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
