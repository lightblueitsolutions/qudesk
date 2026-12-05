import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { signIn } from "./helpers";

/**
 * The local stack cannot mail the second-factor code (D-0099), so this test trusts its own
 * browser for the demo super admin first, exactly as a passed code would (auth_trust_device).
 */
async function trustThisBrowser(email: string): Promise<string> {
  const device = randomBytes(32).toString("base64url");
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try {
    await c.query(
      `insert into private.trusted_devices (user_id, device_hash, expires_at)
       select id, encode(extensions.digest($2::text, 'sha256'), 'hex'), now() + interval '1 hour' from public.users where email = $1`,
      [email, device]);
  } finally {
    await c.end();
  }
  return device;
}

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
  // /settings and /reports redirect to their first section; read the sub-menus there.
  await page.goto("/settings");
  await page.waitForURL(/\/settings\/[a-z-]+/);
  await page.locator('a[href^="/settings/"]').first().waitFor();
  const settings = await hrefs('a[href^="/settings/"]');
  await page.goto("/reports");
  await page.waitForURL(/\/reports\/[a-z_]+/);
  await page.locator('main a[href^="/reports/"]').first().waitFor();
  const reports = await hrefs('main a[href^="/reports/"]');
  expect(settings.length).toBeGreaterThan(5);
  expect(reports.length).toBeGreaterThan(5);

  const broken: string[] = [];
  for (const href of [...new Set([...menu, ...settings, ...reports])]) {
    // A live page can start its own refresh as we leave it, which aborts our navigation; go again once.
    const res = await page.goto(href, { waitUntil: "domcontentloaded" }).catch(() => page.goto(href, { waitUntil: "domcontentloaded" }));
    const notFound = (res?.status() ?? 0) === 404 || (await page.getByText("This page could not be found").count()) > 0;
    // A server render error (D-0106: Settings, Shifts passed a function to a client component).
    await page.waitForLoadState("load").catch(() => {});
    const failed = (res?.status() ?? 0) >= 500 || (await page.getByText(/This page couldn.t load/).count()) > 0;
    if (notFound || failed) broken.push(href);
  }
  expect(broken).toEqual([]);
});
