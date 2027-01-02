import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

/** The logo, the search icon, and what somebody sees after a wrong address (D-0312, D-0313). */
const WIDTHS = [360, 768, 1366];

/** Everyone but demo-desk works at one counter, and starts there; three of these have a search box. */
const STAFF = [
  { username: "demo-reception", starts: /^\/w\//, search: true },
  { username: "demo-arjun", starts: /^\/w\//, search: false },
  { username: "demo-docs", starts: /^\/w\//, search: true },
  { username: "demo-issue", starts: /^\/w\//, search: true },
  { username: "demo-desk", starts: /^\/profile$/, search: false },
];

/** The text of a search box starts to the right of its icon. The large number box of a touchpoint has none (D-0490). */
async function iconIsClear(page: Page, hasIcon: boolean) {
  const box = page.locator("[data-desk-search], [data-testid=token-search]").first();
  await expect(box).toBeVisible();
  const gaps = await box.evaluate((el) => [...el.parentElement!.querySelectorAll(":scope > svg")].map((icon) =>
    el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft) - icon.getBoundingClientRect().right));
  expect(gaps).toHaveLength(hasIcon ? 1 : 0);
  for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(4);
}

for (const s of STAFF) {
  test(`${s.username}: the logo opens their own start page`, async ({ page }) => {
    await signIn(page, s.username, `${s.username}@example.invalid`);
    await page.waitForURL((u) => s.starts.test(u.pathname));
    const start = new URL(page.url()).pathname;
    if (s.search) {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        await iconIsClear(page, s.username !== "demo-docs");
      }
    }
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto("/notifications");
    await page.getByTestId("logo").click();
    await page.waitForURL((u) => u.pathname === start);
  });
}

test("a page somebody may not open leads to one they may, the same way everywhere", async ({ page }) => {
  await signIn(page, "demo-arjun", "demo-arjun@example.invalid");
  await page.waitForURL(/\/w\//);
  const start = new URL(page.url()).pathname;
  for (const path of ["/all", "/today", "/live", "/bookings/list", "/displays/preview", "/reports", "/reports/mix", "/settings", "/settings/users", "/settings/letterhead"]) {
    await page.goto(path);
    await page.waitForURL((u) => u.pathname === start);
    await expect(page.locator("main")).toBeVisible();
  }
});

test("a wrong address shows a page with a way back, inside and outside the menu", async ({ page }) => {
  await signIn(page, "demo-manager", "demo-manager@example.invalid");
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ["/no-such-page", "/today/no-such-page", "/reports/no_such_report"]) {
      const res = await page.goto(path);
      await expect(page.getByTestId("not-found")).toBeVisible();
      if (!path.startsWith("/reports")) expect(res?.status()).toBe(404);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
  }
  await page.getByTestId("not-found").getByRole("link", { name: "Go to your start page" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/reports"));
  await expect(page.getByTestId("not-found")).toHaveCount(0);
});

test("a printed code that does not exist shows a readable page on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const res = await page.goto("/q/nosuchcode");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "This code does not work any more" })).toBeVisible();
});

test.describe("elsewhere", () => {
test.use({ timezoneId: "America/New_York" });
test("the server and the browser draw the same page: no mismatch in the browser log", async ({ page }) => {
  const faults: string[] = [];
  page.on("pageerror", (e) => faults.push(`${new URL(page.url()).pathname}: ${e.message.slice(0, 160)}`));
  // The worst device: its clock is five minutes off, in another time zone.
  await page.clock.install({ time: Date.now() + 300_000 });
  const email = "demo-owner@example.invalid";
  await page.context().addCookies([{ name: "qd_device", value: await trustThisBrowser(email), url: E2E.appUrl }]);
  await signIn(page, "demo", email);
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  const counters = (await c.query<{ id: string }>(`select distinct on (c.type) c.id from public.counters c join public.entities e on e.id = c.entity_id where e.slug = 'demo' and c.deleted_at is null order by c.type, c.number`)).rows;
  await c.end();
  for (const path of ["/today", "/live", "/shifts", "/bookings", "/bookings/list", "/profile", "/settings/organisation", "/settings/locations", "/settings/users", "/reports/mix", ...counters.map((x) => `/w/${x.id}`)]) {
    await page.goto(path);
    await expect(page.locator("main")).toBeVisible();
    await page.waitForLoadState("networkidle");
  }
  expect(faults).toEqual([]);
});
});
