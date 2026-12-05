import { Client } from "pg";
import { seedDemo } from "../../scripts/seed-demo";
import { E2E } from "./env";

/**
 * A fixed-offset zone where it is now between 11:00 and 11:59, so the demo centre's 09:00 to
 * 13:00 shifts are open whenever the suite runs (D-0106). Etc/GMT signs are inverted.
 */
export function lateMorningZone(now = new Date()): string {
  const offset = 11 - now.getUTCHours(); // -12 .. 11
  return offset === 0 ? "Etc/GMT" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
}

/** Seeds the local stack: the server RPC secret's hash and both demo organisations. */
export default async function globalSetup() {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try {
    await c.query(
      `insert into private.server_secrets (name, hash) values ('server_rpc', encode(extensions.digest($1, 'sha256'), 'hex'))
       on conflict (name) do update set hash = excluded.hash`, [E2E.serverRpcSecret]);
    await seedDemo(c, { adminEmail: "demo-owner@example.invalid", adminPassword: E2E.password, staffPassword: E2E.password, historyDays: 8, log: console.log,
      timeZone: lateMorningZone(), allWeek: true });
  } finally {
    await c.end();
  }
}
