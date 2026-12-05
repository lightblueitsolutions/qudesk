import { Client } from "pg";
import { seedDemo } from "../../scripts/seed-demo";
import { E2E } from "./env";

/** Seeds the local stack: the server RPC secret's hash and both demo organisations. */
export default async function globalSetup() {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try {
    await c.query(
      `insert into private.server_secrets (name, hash) values ('server_rpc', encode(extensions.digest($1, 'sha256'), 'hex'))
       on conflict (name) do update set hash = excluded.hash`, [E2E.serverRpcSecret]);
    await seedDemo(c, { adminEmail: "demo-owner@example.invalid", adminPassword: E2E.password, staffPassword: E2E.password, historyDays: 8, log: console.log });
  } finally {
    await c.end();
  }
}
