import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

/** Where an organisation's own files are, each under a folder with its id (logos, recorded voices). */
const BUCKETS = ["brand", "voice"];
const PAGE = 100;

async function removeFiles(db: SupabaseClient, organisation: string): Promise<boolean> {
  for (const name of BUCKETS) {
    const bucket = db.storage.from(name);
    for (let round = 0; ; round++) {
      const { data, error } = await bucket.list(organisation, { limit: PAGE });
      if (error || round > 50) return false;
      if (!data.length) break;
      if ((await bucket.remove(data.map((f) => `${organisation}/${f.name}`))).error) return false;
    }
  }
  return true;
}

/**
 * Goes on with the deletion of organisations a Product Admin asked for (D-0373): a part of the
 * database rows, then the files, then the people's accounts at Supabase Auth. What fails is
 * tried again at the next minute; the database raises the alarm when it takes too long.
 */
export async function removeOrganisations(db: SupabaseClient): Promise<number> {
  const { data, error } = await db.rpc("job_deletion_step");
  if (error) throw new Error("deletion_failed");
  const { accounts, files } = data as { accounts: string[]; files: string[] };
  const gone: string[] = [];
  for (const id of accounts) {
    const r = await db.auth.admin.deleteUser(id);
    // Not found: it never had an account, or an earlier try removed it.
    if (!r.error || r.error.status === 404) gone.push(id);
  }
  const emptied: string[] = [];
  for (const id of files) if (await removeFiles(db, id)) emptied.push(id);
  if (gone.length || emptied.length) await db.rpc("job_deletion_done", { p_accounts: gone, p_files: emptied });
  return gone.length + emptied.length;
}

/** Removes uploads nobody uses, a day after they came (D-0466). What fails is tried again at the next minute. */
export async function removeUnusedFiles(db: SupabaseClient): Promise<number> {
  const { data, error } = await db.rpc("job_unused_files");
  if (error) throw new Error("unused_files_failed");
  const files = data as { bucket: string; name: string }[];
  const gone: typeof files = [];
  for (const bucket of new Set(files.map((f) => f.bucket))) {
    const those = files.filter((f) => f.bucket === bucket);
    if (!(await db.storage.from(bucket).remove(those.map((f) => f.name))).error) gone.push(...those);
  }
  if (gone.length) await db.rpc("job_unused_files_done", { p_files: gone });
  return gone.length;
}
