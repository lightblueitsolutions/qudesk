import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

/** No answer, too busy or broken: not an answer about this person. */
const isOutage = (e: { status?: number } | null) => !!e && (!e.status || e.status >= 500 || e.status === 429);

/**
 * User provisioning (decision-log D-0021): creates the Supabase Auth user for each invited
 * QuDesk user, with the same id, and with the password hash an admin set (D-0135) or no
 * password. Safe to re-run: an existing auth user with that id counts as done; if an admin
 * set a password meanwhile, it is put on that account. The job route passes its own client.
 *
 * Only a clear "no" from Supabase Auth counts as one of the 10 tries. While Auth is down or
 * busy nothing is counted, so an outage never makes a person's sign-in given up. Auth can also
 * answer "broken" about one person only, so the next person is tried all the same; after three
 * people without any clear answer the rest waits for the next minute.
 */
const SILENT_LIMIT = 3;

export async function provisionUsers(db: SupabaseClient): Promise<number> {
  const { data, error } = await db.rpc("job_provisioning_pending", { p_limit: 20 });
  if (error) throw new Error("pending_failed");

  let done = 0;
  let silent = 0;
  for (const row of (data ?? []) as { user_id: string; email: string; password_hash: string | null }[]) {
    const hash = row.password_hash ? { password_hash: row.password_hash } : {};
    const created = await db.auth.admin.createUser({ id: row.user_id, email: row.email, email_confirm: true, ...hash });
    let failure: string | null = created.error ? created.error.code ?? "create_failed" : null;
    if (failure) {
      const existing = await db.auth.admin.getUserById(row.user_id);
      if (isOutage(existing.error)) {
        if (++silent >= SILENT_LIMIT) return done;
        continue;
      }
      silent = 0;
      if (existing.data?.user) {
        failure = null;
        if (row.password_hash) {
          const updated = await db.auth.admin.updateUserById(row.user_id, hash);
          if (isOutage(updated.error)) continue;
          if (updated.error) failure = updated.error.code ?? "update_failed";
        }
      } else if (isOutage(created.error)) {
        continue;
      }
    }
    await db.rpc("job_provisioning_done", { p_user_id: row.user_id, p_error: failure });
    if (!failure) done++;
  }
  return done;
}
