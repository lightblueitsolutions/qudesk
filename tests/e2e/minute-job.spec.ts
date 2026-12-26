import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";

/** The every-minute job on the real stack: sign-ins, the sign-in page and the alarm list (D-0259). */
test("the every-minute job sees the sign-in page and hands over a new alarm", async ({ request }) => {
  const secret = process.env.CRON_SECRET;
  expect(secret, "CRON_SECRET must be the app's own").toBeTruthy();
  expect((await request.get(`${E2E.appUrl}/api/jobs/minute`)).status()).toBe(403);

  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try {
    await c.query(`select private.raise_alarm('job', 'e2e-test')`);
    const res = await request.get(`${E2E.appUrl}/api/jobs/minute`, { headers: { authorization: `Bearer ${secret}` } });
    expect(res.status()).toBe(200);
    // No alarm address here, so the alarm is kept for later instead of being lost.
    const body = await res.json();
    expect(body).toMatchObject({ database: true, signIn: true, emailed: 0 });
    expect(body.alarms).toBeGreaterThanOrEqual(1);
    const { rows } = await c.query(`select emailed_at from private.alarms where key = 'e2e-test' and cleared_at is null`);
    expect(rows).toEqual([{ emailed_at: null }]);
    const beats = await c.query(`select name from private.heartbeats where name in ('app_watch', 'sign_in_page', 'cron:qudesk-minute') order by 1`);
    expect(beats.rows.map((r) => r.name)).toEqual(["app_watch", "cron:qudesk-minute", "sign_in_page"]);
  } finally {
    await c.query(`select private.clear_alarm('job', 'e2e-test')`);
    await c.end();
  }
});
