import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";

const ROOT = path.resolve(__dirname, "..", "..");
export const TEST_DB = "qudesk_test";
export const SERVER_SECRET = "test-server-secret-not-used-anywhere-else-0123456789";

function url(db?: string) {
  const u = new URL(process.env.DATABASE_URL ?? "postgres://postgres@localhost:54329/postgres");
  if (db) u.pathname = `/${db}`;
  return u.toString();
}

/**
 * Tests act as people signed in through QuDesk: a Supabase session that QuDesk recorded (D-0280),
 * its second step just passed (D-0287). Tests about the step itself make their own sessions.
 */
const SESSIONS = `
  create schema if not exists qd_test;
  create or replace function qd_test.session_of(p_user uuid) returns uuid language plpgsql as $$
  declare v uuid;
  begin
    select s.id into v from private.app_sessions s join auth.sessions a on a.id = s.id
      where s.user_id = p_user and s.revoked_at is null and private.sign_in_counts(p_user, s.sign_in_complete, s.created_at)
      order by s.created_at desc limit 1;
    if v is null then
      -- Supabase's own table wants the sign-in account first; the made-up people have none.
      insert into auth.users (id, email) values (p_user, p_user || '@example.invalid') on conflict do nothing;
      insert into auth.sessions (id, user_id) values (gen_random_uuid(), p_user) returning id into v;
      insert into private.app_sessions (id, entity_id, user_id, sign_in_complete, second_step_at, second_step_by)
        values (v, (select entity_id from public.users where id = p_user), p_user, true, now(), 'app');
    end if;
    return v;
  end $$;
`;

/** AI apps are open to the demo organisation only (D-0421); the tests make their own organisations. One test proves the hold. */
const AI_OPEN = `insert into private.app_config (key, value) values ('ai_open_to', 'all') on conflict (key) do update set value = excluded.value`;

/**
 * QD_TEST_ON_SUPABASE=1 runs the tests inside the database of a local Supabase stack, on its own
 * roles, sign-in tables and rights instead of the stand-in of shim.sql (D-0268). The stack has
 * the migrations already. Local only: the company-wall tests write made-up organisations.
 */
async function onSupabase() {
  if (!/^(localhost|127\.0\.0\.1)$/.test(new URL(url()).hostname)) throw new Error("QD_TEST_ON_SUPABASE is for a local stack only");
  const db = new Client({ connectionString: url() });
  await db.connect();
  await db.query(`insert into private.server_secrets (name, hash) values ('server_rpc', encode(extensions.digest($1, 'sha256'), 'hex'))
    on conflict (name) do update set hash = excluded.hash`, [SERVER_SECRET]);
  await db.query(SESSIONS);
  await db.query(AI_OPEN);
  await db.end();
  process.env.QD_TEST_DATABASE_URL = url();
}

export default async function setup() {
  if (process.env.QD_TEST_ON_SUPABASE === "1") return onSupabase();
  const admin = new Client({ connectionString: url() });
  await admin.connect();
  await admin.query(`drop database if exists ${TEST_DB} with (force)`);
  await admin.query(`create database ${TEST_DB}`);
  await admin.end();

  const db = new Client({ connectionString: url(TEST_DB) });
  await db.connect();
  const files = [
    path.join(ROOT, "supabase", "tests", "shim.sql"),
    ...fs.readdirSync(path.join(ROOT, "supabase", "migrations")).filter((f) => f.endsWith(".sql")).sort()
      .map((f) => path.join(ROOT, "supabase", "migrations", f)),
    path.join(ROOT, "supabase", "seed", "catalogues.sql"),
  ];
  for (const f of files) {
    try {
      await db.query(fs.readFileSync(f, "utf8"));
    } catch (e) {
      throw new Error(`${path.basename(f)}: ${(e as Error).message}`);
    }
  }
  // Seed twice to prove the catalogue seed is re-runnable (07 §4 rule 6).
  await db.query(fs.readFileSync(path.join(ROOT, "supabase", "seed", "catalogues.sql"), "utf8"));
  await db.query(`insert into private.server_secrets (name, hash) values ('server_rpc', encode(extensions.digest($1, 'sha256'), 'hex'))`, [SERVER_SECRET]);
  await db.query(SESSIONS);
  await db.query(AI_OPEN);
  await db.end();
  process.env.QD_TEST_DATABASE_URL = url(TEST_DB);
}
