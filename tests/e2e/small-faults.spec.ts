import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers";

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

/** The text of a search box starts to the right of its icon. */
async function iconIsClear(page: Page) {
  const box = page.locator("[data-desk-search], [data-testid=token-search]").first();
  await expect(box).toBeVisible();
  const gap = await box.evaluate((el) => {
    const icon = el.parentElement!.querySelector("svg")!.getBoundingClientRect();
    return el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft) - icon.right;
  });
  expect(gap).toBeGreaterThanOrEqual(4);
}

for (const s of STAFF) {
  test(`${s.username}: the logo opens their own start page`, async ({ browser }) => {
    const page = await (await browser.newContext()).newPage();
    await signIn(page, s.username, `${s.username}@example.invalid`);
    await page.waitForURL((u) => s.starts.test(u.pathname));
    const start = new URL(page.url()).pathname;
    if (s.search) {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        await iconIsClear(page);
      }
    }
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto("/notifications");
    await page.getByTestId("logo").click();
    await page.waitForURL((u) => u.pathname === start);
    await expect(page.getByText("You don't have access to this page")).toHaveCount(0);
  });
}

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
