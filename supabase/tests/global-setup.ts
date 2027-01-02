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
  await db.end();
  process.env.QD_TEST_DATABASE_URL = url(TEST_DB);
}
