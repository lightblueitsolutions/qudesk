import { expect, test } from "@playwright/test";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

/**
 * Every link in a super admin's menu opens a real page (D-0101): sidebar entries, every
 * workspace (front desk, hall desk, service, touchpoint, pipeline), every settings section
 * and every report. A 404 or a server error anywhere fails the build.
 */
test("a super admin can open every menu link, settings section and report", async ({ page }) => {
  test.setTimeout(180_000);
  const email = "demo-owner@example.invalid";
  const device = await trustThisBrowser(email);
  await page.context().addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
  await signIn(page, "demo", email);
  await page.goto("/today");
  const nav = page.getByRole("navigation", { name: "Main menu" });
  await expect(nav).toBeVisible();
  const hrefs = async (sel: string) =>
    [...new Set(await page.locator(sel).evaluateAll((as) => as.map((a) => (a.getAttribute("href") ?? "").split("?")[0]!)))].filter((h) => h.startsWith("/"));

  const menu = await hrefs('nav[aria-label="Main menu"] a[href]');
  expect(menu.filter((h) => h.startsWith("/w/")).length).toBeGreaterThanOrEqual(5);
  // /settings redirects to its first section; the sub-menu is there.
  await page.goto("/settings");
  await page.waitForURL(/\/settings\/[a-z-]+/);
  await page.locator('a[href^="/settings/"]').first().waitFor();
  const settings = await hrefs('a[href^="/settings/"]');
  // The menu holds one link for each family of reports; the reports of a family are the tabs of its pages (D-0490).
  await page.goto("/reports");
  await page.waitForURL(/\/reports\/[a-z_]+/);
  const reports: string[] = [];
  for (const family of menu.filter((h) => h.startsWith("/reports/"))) {
    await page.goto(family);
    await page.locator('main a[href^="/reports/"]').first().waitFor();
    reports.push(...(await hrefs('main a[href^="/reports/"]')));
  }
  expect(settings.length).toBeGreaterThan(5);
  expect(new Set(reports).size).toBe(16);

  const broken: string[] = [];
  for (const href of [...new Set([...menu, ...settings, ...reports])]) {
    // A live page can start its own refresh as we leave it, which aborts our navigation; go again once.
    const res = await page.goto(href, { waitUntil: "domcontentloaded" }).catch(() => page.goto(href, { waitUntil: "domcontentloaded" }));
    const notFound = (res?.status() ?? 0) === 404 || (await page.getByTestId("not-found").count()) > 0;
    // A server render error (D-0104: Settings, Shifts passed a function to a client component).
    await page.waitForLoadState("load").catch(() => {});
    const failed = (res?.status() ?? 0) >= 500 || (await page.getByText(/^(This page couldn.t load|Something went wrong|QuDesk cannot be reached)/).count()) > 0;
    if (notFound || failed) broken.push(href);
  }
  expect(broken).toEqual([]);
});
