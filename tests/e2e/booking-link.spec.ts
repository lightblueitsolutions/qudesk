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
