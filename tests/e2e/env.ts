/**
 * End-to-end settings. Everything here points at the local Supabase stack that
 * `supabase start` runs (its well-known local development keys, not secrets) and at
 * test-only passwords. Override with env vars in CI if the stack runs elsewhere.
 */
export const E2E = {
  dbUrl: process.env.E2E_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
  supabaseUrl: process.env.E2E_SUPABASE_URL ?? "http://127.0.0.1:54321",
  mailpitUrl: process.env.E2E_MAILPIT_URL ?? "http://127.0.0.1:54324",
  appUrl: process.env.E2E_APP_URL ?? "http://localhost:3100",
  /** The same build with the robot check's test keys, for the public booking page (see robot-check-stand-in.mjs). */
  linkUrl: process.env.E2E_LINK_URL ?? "http://localhost:3101",
  /** Must equal the app server's SERVER_RPC_SECRET; CI sets both from one random value. */
  serverRpcSecret: process.env.SERVER_RPC_SECRET ?? `e2e-local-${"0".repeat(40)}`,
  /** Test-only password given to every demo user on the local stack. */
  password: process.env.E2E_PASSWORD ?? "Demo-e2e-pass-2026",
};
