import { NextResponse } from "next/server";
import { isJobRequest } from "@/lib/jobs/auth";
import { provisionUsers } from "@/lib/jobs/provision";
import { supabaseService } from "@/lib/supabase/service";

/**
 * Prepares new sign-ins now: the app asks for this right after an admin adds someone, so
 * nobody waits for the every-minute job (app/api/jobs/minute), which catches what this misses.
 */
export async function POST(request: Request) {
  if (!isJobRequest(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  try {
    return NextResponse.json({ provisioned: await provisionUsers(supabaseService()) });
  } catch {
    return NextResponse.json({ error: "pending_failed" }, { status: 500 });
  }
}
