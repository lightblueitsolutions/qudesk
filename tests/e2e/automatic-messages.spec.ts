import { expect, test, type Page } from "@playwright/test";
import { E2E } from "./env";
import { connectPretendSms, query, signIn, trustThisBrowser } from "./helpers";

/**
 * Automatic messages with the pretend provider (03 §14, M9). The scheduler of the real database
 * stack asks the app to send, once a minute, exactly as the live one does. Nothing leaves this machine.
 */

const DEMO = `(select id from public.entities where slug = 'demo')`;
const OWNER = "demo-owner@example.invalid";

async function openAsOwner(page: Page, path: string) {
  await page.context().addCookies([{ name: "qd_device", value: await trustThisBrowser(OWNER), url: E2E.appUrl }]);
  await signIn(page, "demo", OWNER);
  await page.goto(path);
}

test.beforeAll(() => query(`delete from public.outbox where entity_id = ${DEMO}`));
test.afterAll(async () => {
  await query(`delete from private.app_config where key = 'app_url'`);
  await query(`delete from public.outbox where entity_id = ${DEMO}`);
  await query(`delete from public.messaging_connections where entity_id = ${DEMO}`);
  await query(`delete from public.settings where entity_id = ${DEMO} and key in ('messages.channels', 'notifications.channels')`);
  await query(`delete from public.displays where name = 'E2E silent TV'`);
  await query(`update public.users set phone = null where email = $1`, [OWNER]);
});

test("without a connected account the page says what is needed and has no switch that does nothing", async ({ page }) => {
  await openAsOwner(page, "/settings/messaging");
  await expect(page.getByTestId("nothing-connected")).toBeVisible();
  await expect(page.getByRole("switch")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save channels" })).toHaveCount(0);
  await page.locator("summary", { hasText: "SMS" }).first().click();
  await expect(page.getByTestId("needed-sms")).toContainText("DLT portal");
  // Notices to the team: the list, but no way that does not work.
  await expect(page.getByTestId("team-notices")).toContainText("Password changed");
  await expect(page.getByTestId("team-notices").getByRole("checkbox", { name: /SMS|WhatsApp/ })).toHaveCount(0);
});

test("a company connects the pretend provider and its test message is accepted", async ({ page }) => {
  await openAsOwner(page, "/settings/messaging");
  await connectPretendSms(page);
  expect(await query(`select status, provider from public.messaging_connections where entity_id = ${DEMO}`)).toEqual([{ status: "active", provider: "test" }]);
});

test("a message due now is sent within a minute by the database's own clock, once and never twice", async () => {
  test.setTimeout(200_000);
  const [m] = await query<{ id: string }>(
    `with c as (insert into public.contacts (entity_id, phone_e164) values (${DEMO}, $1) returning id, entity_id),
          k as (insert into public.consents (entity_id, contact_id, given, source, confirmed_at) select entity_id, id, true, 'desk', now() from c)
     insert into public.outbox (entity_id, kind, channel, contact_id, payload) select entity_id, 'token_issued', 'sms', id, '{"position": 3}' from c returning id`, [`+9198${String(Date.now()).slice(-8)}`]);
  await query(`insert into private.app_config (key, value) values ('app_url', $1) on conflict (key) do update set value = excluded.value`, [E2E.appUrl.replace("localhost", "host.docker.internal")]);
  const row = async () => (await query<{ status: string; attempts: number; provider_message_id: string; payload: object }>(`select status, attempts, provider_message_id, payload from public.outbox where id = $1`, [m!.id]))[0]!;
  await expect.poll(async () => (await row()).status, { timeout: 75_000, intervals: [1000] }).toBe("sent");
  const first = await row();
  expect(first).toMatchObject({ attempts: 1, payload: {} });
  // The next minute passes, and nothing is sent again.
  await new Promise((r) => setTimeout(r, 62_000));
  expect(await row()).toEqual(first);
});

test("a display goes silent: managers read it in the app and get it by SMS once that is switched on", async ({ page }) => {
  test.setTimeout(150_000);
  await openAsOwner(page, "/settings/messaging");
  const team = page.getByTestId("team-notices");
  await team.getByRole("checkbox", { name: /SMS/ }).check();
  await team.getByRole("button", { name: "Save" }).click();
  await expect(team.getByText("Saved.")).toBeVisible();
  await query(`update public.users set phone = '+919810000002' where email = $1`, [OWNER]);
  await query(`insert into public.displays (entity_id, location_id, name, secret_hash, paired_at, last_heartbeat_at)
    select ${DEMO}, id, 'E2E silent TV', repeat('e', 64), now() - interval '1 day', now() - interval '6 minutes' from public.locations where entity_id = ${DEMO} order by created_at limit 1`);
  await expect.poll(async () => (await query<{ status: string }>(`select status from public.outbox where kind = 'tv_offline' and channel = 'sms' and entity_id = ${DEMO} and user_id = (select id from public.users where email = $1)`, [OWNER])).map((r) => r.status), { timeout: 130_000, intervals: [1000] }).toContain("sent");
  await page.goto("/notifications");
  await expect(page.getByText("E2E silent TV offline 5 min").first()).toBeVisible();
});

test("a visitor replies STOP: the next message is not sent and staff see why", async ({ page, request }) => {
  const phone = `+9197${String(Date.now()).slice(-8)}`;
  const [m] = await query<{ id: string }>(
    `with c as (insert into public.contacts (entity_id, phone_e164) values (${DEMO}, $1) returning id, entity_id),
          k as (insert into public.consents (entity_id, contact_id, given, source, confirmed_at) select entity_id, id, true, 'desk', now() from c)
     insert into public.outbox (entity_id, kind, channel, contact_id, payload, send_after)
     select entity_id, 'token_issued', 'sms', id, '{"position": 3}', now() + interval '1 hour' from c returning id`, [phone]);
  await openAsOwner(page, "/settings/messaging");
  const replies = page.getByTestId("replies-sms");
  await expect(replies).toContainText("No reply received yet");
  const address = new URL((await replies.locator("code").first().textContent())!).pathname;

  expect((await request.post(`${E2E.appUrl}${address}x`, { form: { sender: phone.slice(1), message: "STOP" } })).status()).toBe(404);
  expect((await request.post(`${E2E.appUrl}${address}`, { form: { sender: phone.slice(1), message: "Stop" } })).status()).toBe(200);
  expect(await query(`select status, error, payload from public.outbox where id = $1`, [m!.id])).toEqual([{ status: "dropped", error: "stopped", payload: {} }]);

  await page.reload();
  await expect(replies).toContainText("Last reply");
  await page.goto("/settings/templates?tab=log");
  await expect(page.getByText("replied STOP").first()).toBeVisible();
});
