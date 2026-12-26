import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

/**
 * The public booking link without the keys of its robot check (03 §4, D-0256). CI sets none,
 * so a link that is switched on must say that it takes no bookings, and make none.
 */

const CODE = "E2ELINK";

async function db<T>(run: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try {
    return await run(c);
  } finally {
    await c.end();
  }
}
const bookings = () => db(async (c) => (await c.query<{ n: number }>("select count(*)::int n from public.bookings b join public.entities e on e.id = b.entity_id where e.slug = 'demo'")).rows[0]!.n);

test.beforeAll(() => db((c) => c.query(
  `insert into public.booking_links (entity_id, location_id, label, code, active)
   select e.id, l.id, 'Website', $1, true from public.entities e join public.locations l on l.entity_id = e.id where e.slug = 'demo' order by l.created_at limit 1
   on conflict (code) do update set active = true`, [CODE])));

test("a booking link without the robot check books nobody and says so", async ({ page }) => {
  const before = await bookings();
  for (const width of [360, 768, 1366]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`/b/demo/${CODE}`);
    await expect(page.getByRole("heading", { name: /^Online .* is not open right now$/ })).toBeVisible();
    await expect(page.getByRole("textbox")).toHaveCount(0);
    await expect(page.getByRole("button")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  expect(await bookings()).toBe(before);
});

test("Settings tells staff that the links are not open yet", async ({ page }) => {
  const email = "demo-owner@example.invalid";
  await page.context().addCookies([{ name: "qd_device", value: await trustThisBrowser(email), url: E2E.appUrl }]);
  await signIn(page, "demo", email);
  await page.goto("/settings/booking-links");
  await expect(page.getByText(/^These links take no .* yet\./)).toBeVisible();
});

test("a new link shows its long address once, a newer one ends it, and an old short one is ended by hand (D-0383)", async ({ page, browser }) => {
  const email = "demo-owner@example.invalid";
  await page.context().addCookies([{ name: "qd_device", value: await trustThisBrowser(email), url: E2E.appUrl }]);
  await signIn(page, "demo", email);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/settings/booking-links");
  const label = `Poster ${Date.now().toString().slice(-6)}`;
  const visitor = await (await browser.newContext()).newPage();
  const opens = async (address: string) => {
    // The second server has the test keys of the robot check, so it shows whether the link itself works.
    await visitor.goto(address.replace(E2E.appUrl, E2E.linkUrl));
    await expect(visitor.getByRole("heading").first()).toBeVisible();
    return (await visitor.getByRole("heading", { name: /^This link is not taking / }).count()) === 0;
  };
  const row = page.getByRole("row", { name: new RegExp(label) });

  await page.getByRole("button", { name: "Add link" }).click();
  await page.getByLabel("Label").fill(label);
  await page.getByRole("switch", { name: "On" }).or(page.getByRole("checkbox", { name: "On" })).first().check({ force: true });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const address = page.getByRole("textbox", { name: "Link", exact: true });
  await expect(address).toHaveValue(/\/b\/demo\/[A-Za-z0-9_-]{43}$/);
  const first = await address.inputValue();
  await expect(page.getByRole("img", { name: "QR code of the link" })).toBeVisible();
  await page.screenshot({ path: "test-results/screens/link-ready-1366.png" });
  await page.getByRole("button", { name: "Done" }).click();
  await expect(row).toContainText("Shown once, when it was made.");
  expect(await opens(first)).toBe(true);

  await row.getByRole("button", { name: "New address" }).click();
  await page.getByRole("button", { name: "Make a new address" }).click();
  await expect(address).toHaveValue(/[A-Za-z0-9_-]{43}$/);
  const second = await address.inputValue();
  await page.getByRole("button", { name: "Done" }).click();
  expect(await opens(second)).toBe(true);
  expect(await opens(first)).toBe(false);

  const old = page.getByRole("row", { name: new RegExp(`/b/demo/${CODE}`) });
  await old.getByRole("button", { name: "New address" }).click();
  await page.getByRole("button", { name: "Make a new address" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(old).toContainText("It stops on");
  expect(await opens(`${E2E.appUrl}/b/demo/${CODE}`)).toBe(true);
  await page.setViewportSize({ width: 768, height: 900 });
  await page.screenshot({ path: "test-results/screens/links-768.png", fullPage: true });
  await old.getByRole("button", { name: "End old address" }).click();
  await page.getByRole("button", { name: "End it now" }).click();
  await expect(old).toHaveCount(0);
  expect(await opens(`${E2E.appUrl}/b/demo/${CODE}`)).toBe(false);
  await visitor.context().close();
});

test("a print carries a long code that opens the organisation's address (D-0383)", async ({ page }) => {
  const visit = await db(async (c) => {
    const v = (await c.query(`select v.id, v.entity_id, v.location_id from public.visits v join public.entities e on e.id = v.entity_id where e.slug = 'demo' order by v.checked_in_at desc limit 1`)).rows[0];
    await c.query(`insert into public.settings (entity_id, level, scope_id, key, value) values ($1, 'location', $2, 'print.qr_enabled', 'true'), ($1, 'location', $2, 'print.qr_destination', '"https://example.test/review"') on conflict do nothing`, [v.entity_id, v.location_id]);
    return v as { id: string; location_id: string };
  });
  const email = "demo-owner@example.invalid";
  await page.context().addCookies([{ name: "qd_device", value: await trustThisBrowser(email), url: E2E.appUrl }]);
  await signIn(page, "demo", email);
  await page.goto(`/print/token/${visit.id}`);
  await expect(page.locator(".qr svg")).toBeVisible();
  expect(await db(async (c) => (await c.query(`select count(*)::int n from private.qr_codes where location_id = $1`, [visit.location_id])).rows[0].n)).toBe(1);
  await page.screenshot({ path: "test-results/screens/print-qr.png" });
});
