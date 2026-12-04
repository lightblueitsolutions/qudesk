import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { serverRpcSecret, supabaseAnon } from "@/lib/supabase/server";

/**
 * The TV page's only door to the database (03 §12, D-0030). The TV holds a long random
 * device secret; pairing sends only its SHA-256 to the database. Every call carries the
 * server secret, so the anon role cannot reach these functions directly.
 */
const Body = z.object({ action: z.enum(["pair", "feed", "heartbeat"]), device: z.string().regex(/^[0-9a-f]{64}$/) });

export async function POST(request: NextRequest) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_device" }, { status: 400 });
  const { action, device } = parsed.data;
  const anon = supabaseAnon();
  const secret = serverRpcSecret();
  const ip = (request.headers.get("x-forwarded-for") ?? request.headers.get("x-real-ip") ?? "").split(",")[0]!.trim() || null;

  const call =
    action === "pair"
      ? anon.rpc("display_pair_start", { p_secret: secret, p_device_hash: createHash("sha256").update(device).digest("hex"), p_ip: ip })
      : anon.rpc(action === "feed" ? "display_feed" : "display_heartbeat", { p_secret: secret, p_device_secret: device });
  const { data, error } = await call;
  if (error) {
    const code = error.message.startsWith("QD:") ? error.message.slice(3) : "try_again";
    return NextResponse.json({ error: code }, { status: code === "rate_limited" ? 429 : 400 });
  }
  return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
}
