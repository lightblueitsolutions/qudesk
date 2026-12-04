import "server-only";

import { createClient } from "@supabase/supabase-js";
import { supabaseEnv } from "./env";

/**
 * Service-role client. ONLY for background jobs under app/api/jobs/, which are protected
 * by CRON_SECRET and never run in a user's request (instructions §9). A unit test fails
 * if any other module imports this file.
 */
export function supabaseService() {
  const { url } = supabaseEnv();
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) throw new Error("SUPABASE_SECRET_KEY must be set for jobs");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}
