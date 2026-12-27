import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

/**
 * Adding a user in steps (D-0138): details and role, where they work, modules, sign-in.
 * Switching a module off really removes that area from their permissions. Screenshots of
 * each step go to test-results/screens for the pull request.
 */
test("add a user step by step, with a module switched off", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1366, height: 900 });
  const email = "demo-owner@example.invalid";
  const device = await trustThisBrowser(email);
  await page.context().addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
  await signIn(page, "demo", email);
  await page.goto("/settings/users");
  const shot = (name: string) => page.screenshot({ path: `test-results/screens/${name}.png` });

  await page.getByRole("button", { name: /^Add / }).first().click();
  const sheet = page.locator("dialog[open]");
  await expect(sheet.getByRole("button", { name: /Details/ })).toBeVisible();
  const username = `e2e_${Date.now().toString(36)}`;
  await sheet.getByLabel("First name").fill("Test");
  await sheet.getByLabel("Last name (optional)").fill("Person");
  await sheet.locator('input[name="username"]').fill(username);
  await expect(sheet.getByText("Available")).toBeVisible();
  await sheet.getByLabel("Sign-in email").fill(`${username}@example.invalid`);
  await sheet.locator('input[name="role_id"]').nth(1).check();
  await shot("1-details");

  await sheet.getByRole("button", { name: "Next" }).click();
  await shot("2-where");
  const firstDesk = sheet.locator('input[type="checkbox"][name^="ws_"]').first();
  if (await firstDesk.count()) await firstDesk.check();
  await shot("2-where-desk");

  await sheet.getByRole("button", { name: "Next" }).click();
  // One column per {location}: untick the first one's bookings module (D-0150).
  const bookings = sheet.locator('input[data-module="bookings"]').first();
  await shot("3-modules");
  const hadBookings = await bookings.isChecked().catch(() => false);
  if (hadBookings) await bookings.uncheck();

  await sheet.getByRole("button", { name: "Next" }).click();
  // Invite link is the default first password (D-0149); this test sets one instead.
  await sheet.getByRole("radio", { name: /Set the password myself/ }).check();
  await sheet.locator('input[name="password"]').fill("Desk2026check");
  await sheet.locator('input[name="password_confirm"]').fill("Desk2026check");
  await shot("4-signin");
  await sheet.getByRole("button", { name: /^Add / }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);

  const db = new Client({ connectionString: E2E.dbUrl });
  await db.connect();
  try {
    const r = await db.query(`select array_agg(x.module_key) m from public.user_location_module_exclusions x join public.users u on u.id = x.user_id where u.username = $1`, [username]);
    const off = (r.rows[0]?.m ?? []) as string[];
    if (hadBookings) expect(off).toContain("bookings");
    else expect(off).toEqual([]);
  } finally {
    await db.end();
  }

  await page.getByRole("button", { name: "Edit" }).first().click();
  await expect(page.locator("dialog[open]")).toHaveCount(1);
  await page.locator("dialog[open]").getByRole("button", { name: /Modules/ }).click();
  await shot("5-edit-modules");
});
