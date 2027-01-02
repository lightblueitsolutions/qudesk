import { expect, test, type Page } from "@playwright/test";
import { E2E } from "./env";
import { query, signIn, trustThisBrowser } from "./helpers";

/** The rest of the organisation's page, the set-up switch and a suspended organisation (v8.1 §2.3, §2.5, §2.6, §3.3). */
const EMAIL = "demo-owner@example.invalid";

async function asAdmin(page: Page) {
  const device = await trustThisBrowser(EMAIL);
  await page.context().addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
  await signIn(page, "demo", EMAIL);
}

test("the financial year, the word for who runs a location, and the Super Admin; the short name follows the name", async ({ page }) => {
  await asAdmin(page);
  await page.goto("/settings/organisation");
  const year = page.getByLabel("Financial year starts in");
  await expect(year).toHaveValue("4");
  await expect(async () => { // the page may still be waking up
    await year.selectOption("4");
    await year.selectOption("7");
    await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.getByLabel(/^Common words for who runs a/).selectOption("Branch manager");
  await expect(page.getByLabel("Word for many of them")).toHaveValue("Branch managers");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(async () => (await query(`select financial_year_start y from public.entities where slug = 'demo'`))[0]).toEqual({ y: 7 });
  await expect(page.getByTestId("super-admins")).toContainText(EMAIL);
  await page.goto("/reports/mix?period=fy");
  await expect(page.locator('select[name="period"]')).toHaveValue("fy");

  await page.goto("/settings/locations");
  await expect(page.getByRole("main")).toBeVisible();
  await page.getByRole("button", { name: /^Add / }).first().click();
  const sheet = page.locator("dialog[open]");
  await sheet.locator('input[name="name"]').fill("North Street Service Centre");
  await expect(sheet.locator('input[name="short_name"]')).toHaveValue("North Street Se");
  await sheet.locator('input[name="short_name"]').fill("North");
  await sheet.locator('input[name="name"]').fill("North Street");
  await expect(sheet.locator('input[name="short_name"]')).toHaveValue("North");

  await query(`update public.entities set financial_year_start = null where slug = 'demo'`);
  await query(`delete from public.labels where key = 'location_head' and entity_id = (select id from public.entities where slug = 'demo')`);
});

test("the set-up steps can be switched on and off", async ({ page }) => {
  await asAdmin(page);
  await page.goto("/settings/organisation");
  await page.getByTestId("setup-on").click();
  await page.waitForURL("**/setup");
  // Until they are finished or switched off, every page leads back to them.
  await page.goto("/today");
  await expect(page).toHaveURL(/\/setup$/);
  await page.getByTestId("skip-setup").click();
  await page.waitForURL((u) => u.pathname !== "/setup" && u.pathname !== "/");
  await page.goto("/settings/organisation");
  await expect(page.getByTestId("setup-on")).toBeVisible();
});

test("a suspended organisation: its people sign in and see one page, its Super Admin the subscription", async ({ page, browser }) => {
  await query(`update public.entities set status = 'suspended' where slug = 'demo'`);
  try {
    await asAdmin(page);
    await expect(page).toHaveURL(/\/suspended$/);
    await expect(page.getByRole("heading", { name: "Subscription suspended" })).toBeVisible();
    await expect(page.getByTestId("subscription-usage")).toBeVisible();
    await page.goto("/settings/users");
    await expect(page).toHaveURL(/\/suspended$/);
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL("**/sign-in**");

    const staff = await browser.newPage({ baseURL: E2E.appUrl });
    await signIn(staff, "demo-desk", "demo-desk@example.invalid");
    await expect(staff).toHaveURL(/\/suspended$/);
    await expect(staff.getByText("Your Super Admin can have it made active again.")).toBeVisible();
    await expect(staff.getByTestId("subscription-usage")).toHaveCount(0);
    await staff.close();
  } finally {
    await query(`update public.entities set status = 'active' where slug = 'demo'`);
  }
});
