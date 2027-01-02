import "server-only";

import { cookies } from "next/headers";
import { supabaseServer } from "@/lib/supabase/server";
import { IDLE_COOKIE } from "./cookies";

/** Ends the session of this browser: the row, the sign-in and its cookies (07 §3.4). */
export async function endThisSession(): Promise<void> {
  const jar = await cookies();
  try {
    const supabase = await supabaseServer();
    await supabase.rpc("auth_signed_out");
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // Without Supabase configured (local preview) there is no session to end.
  }
  for (const c of jar.getAll()) if (c.name.startsWith("sb-")) jar.delete(c.name);
  jar.delete(IDLE_COOKIE);
}
