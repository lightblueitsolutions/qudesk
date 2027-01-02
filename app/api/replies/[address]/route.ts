import { messagingKey, openKeys } from "@/lib/messaging/crypto";
import { handleReply } from "@/lib/messaging/replies";
import { serverRpcSecret, supabaseAnon } from "@/lib/supabase/server";

/**
 * The door for replies of visitors (03 §14, D-0443). The SMS or WhatsApp company calls it; each
 * connection has its own secret address. Logs carry no number and no word of a reply.
 */
export const dynamic = "force-dynamic";

async function door(request: Request, { params }: { params: Promise<{ address: string }> }) {
  let key: Buffer;
  try { key = messagingKey(); } catch { return new Response("", { status: 404 }); }
  const db = supabaseAnon();
  return handleReply(request, (await params).address, {
    key,
    connection: async (id) => {
      const { data, error } = await db.rpc("messaging_inbound", { p_secret: serverRpcSecret(), p_connection: id });
      const c = error ? null : (data as { provider: string; encrypted_keys: string } | null);
      try { return c ? { provider: c.provider, keys: openKeys(c.encrypted_keys, key) } : null; } catch { return null; }
    },
    heard: async (id, stops) => {
      const { data, error } = await db.rpc("messaging_reply", { p_secret: serverRpcSecret(), p_connection: id, p_stops: stops });
      if (error) console.error(`[replies] not recorded code=${error.code ?? "?"}`);
      return !error && (data as { ok: boolean }).ok;
    },
  });
}

export const GET = door;
export const POST = door;
