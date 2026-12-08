import { NextResponse } from "next/server";
import { isJobRequest } from "@/lib/jobs/auth";
import { supabaseService } from "@/lib/supabase/service";

/**
 * User provisioning job (decision-log D-0021): creates the Supabase Auth user for each
 * invited QuDesk user, with the same id, and with the password hash an admin set (D-0135)
 * or no password. Safe to re-run: an existing auth user with that id counts as done; if
 * an admin set a password meanwhile, it is put on that account.
 */
export async function POST(request: Request) {
  if (!isJobRequest(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const db = supabaseService();
  const { data, error } = await db.rpc("job_provisioning_pending", { p_limit: 20 });
  if (error) return NextResponse.json({ error: "pending_failed" }, { status: 500 });

  let done = 0;
  for (const row of (data ?? []) as { user_id: string; email: string; password_hash: string | null }[]) {
    const hash = row.password_hash ? { password_hash: row.password_hash } : {};
    const created = await db.auth.admin.createUser({ id: row.user_id, email: row.email, email_confirm: true, ...hash });
    let failure: string | null = created.error ? created.error.code ?? "create_failed" : null;
    if (failure) {
      const existing = await db.auth.admin.getUserById(row.user_id);
      if (existing.data?.user) {
        failure = null;
        if (row.password_hash) {
          const updated = await db.auth.admin.updateUserById(row.user_id, hash);
          if (updated.error) failure = updated.error.code ?? "update_failed";
        }
      }
    }
    await db.rpc("job_provisioning_done", { p_user_id: row.user_id, p_error: failure });
    if (!failure) done++;
  }
  return NextResponse.json({ provisioned: done });
}

/** Vercel Cron calls GET every minute with the same `Bearer CRON_SECRET` header (D-0136). */
export const GET = POST;
