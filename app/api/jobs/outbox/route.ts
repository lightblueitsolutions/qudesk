import { NextResponse } from "next/server";
import { isJobRequest } from "@/lib/jobs/auth";
import { runOutbox } from "@/lib/messaging/sender";
import { serverRpcSecret, supabaseAnon } from "@/lib/supabase/server";

/** A run takes nothing new after 45 seconds and ends within 90: far before the database gives a message to the next sender. */
export const maxDuration = 120;

/**
 * Sends due automatic messages. Called by actions right after they queue one, and every
 * minute by the database's own schedule (with its Vault token). The every-minute job sends too.
 */
export async function POST(request: Request) {
  if (!isJobRequest(request) && !(await isDatabaseKick(request))) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const r = await runOutbox();
  return NextResponse.json(r);
}

async function isDatabaseKick(request: Request): Promise<boolean> {
  const token = request.headers.get("x-qudesk-job");
  if (!token || token.length !== 64) return false;
  const { data } = await supabaseAnon().rpc("job_kick_ok", { p_secret: serverRpcSecret(), p_token: token });
  return data === true;
}

export const dynamic = "force-dynamic";
