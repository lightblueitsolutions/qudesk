import { Client } from "pg";

/** Supabase's own Postgres: it has the extensions and tools the live database has. Pinned by content. */
export const IMAGE = "supabase/postgres@sha256:1fe65f6411963e7aee04b9bbf4dbec784879cf179e447ca54b040454bb01e6a7"; // 17.12.0.006

export const isLocal = (url: string) => /@(localhost|127\.0\.0\.1)[:/]/.test(url);

export async function open(url: string): Promise<Client> {
  const c = new Client({ connectionString: url, ssl: isLocal(url) ? undefined : { rejectUnauthorized: false }, connectionTimeoutMillis: 15_000 });
  c.on("error", () => {});
  await c.connect();
  return c;
}

/**
 * The live database, through the session pooler: GitHub's machines have no IPv6. The host's
 * first part differs by project, so each is tried. QD_DB_URL replaces it in tests.
 */
export async function liveUrl(): Promise<string> {
  if (process.env.QD_DB_URL) return process.env.QD_DB_URL;
  const { SUPABASE_PROJECT_REF: ref, SUPABASE_DB_PASSWORD: password } = process.env;
  if (!ref || !password) throw new Error("SUPABASE_PROJECT_REF and SUPABASE_DB_PASSWORD are needed");
  for (const host of ["aws-1-ap-south-1", "aws-0-ap-south-1"]) {
    const url = `postgresql://postgres.${ref}:${encodeURIComponent(password)}@${host}.pooler.supabase.com:5432/postgres`;
    const c = await open(url).catch(() => null);
    if (!c) continue;
    await c.end();
    if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${url}`);
    return url;
  }
  throw new Error("The live database could not be reached");
}

export type Counts = Record<string, number>;

/** The exact number of rows of every table, in one statement. */
export async function countRows(c: Client): Promise<Counts> {
  const { rows } = await c.query<{ name: string; n: string }>(`
    select n.nspname || '.' || c.relname as name,
      (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text as n
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and n.nspname !~ '^pg_' and n.nspname <> 'information_schema' order by 1`);
  return Object.fromEntries(rows.map((r) => [r.name, Number(r.n)]));
}

/** Tables whose rows differ between a backup's own list and the restored copy. */
export function differences(expected: Counts, found: Counts): string[] {
  return [...new Set([...Object.keys(expected), ...Object.keys(found)])].filter((t) => expected[t] !== found[t]).sort();
}
