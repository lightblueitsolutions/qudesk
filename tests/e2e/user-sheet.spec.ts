import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { query, signIn, trustThisBrowser } from "./helpers";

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

test("a user added on a lost line, or only half, is not called saved with a later change dropped (D-0484)", async ({ page }) => {
  test.setTimeout(120_000);
  const email = "demo-owner@example.invalid";
  await page.context().addCookies([{ name: "qd_device", value: await trustThisBrowser(email), url: E2E.appUrl }]);
  await signIn(page, "demo", email);
  const tag = `e2e_${Date.now().toString(36)}`;
  // A desk that somebody else takes away while the form is open.
  const [desk] = await query<{ id: string }>(`insert into public.counters (entity_id, location_id, name, type, number) select e.id, l.id, $1, 'front_desk', (select max(c.number) + 1 from public.counters c where c.location_id = l.id) from public.entities e join public.locations l on l.entity_id = e.id and l.deleted_at is null where e.slug = 'demo' order by l.created_at limit 1 returning id`, [`Desk ${tag}`]);
  await page.goto("/settings/users");
  const sheet = page.locator("dialog[open]"), add = sheet.getByRole("button", { name: /^Add / });
  const fill = async (username: string) => {
    await expect(async () => { await page.getByRole("button", { name: /^Add / }).first().click(); await expect(sheet.getByLabel("First name")).toBeVisible({ timeout: 1_000 }); }).toPass();
    await sheet.getByLabel("First name").fill("Test");
    await sheet.getByLabel("Last name (optional)").fill("Before");
    await sheet.locator('input[name="username"]').fill(username);
    await sheet.getByLabel("Sign-in email").fill(`${username}@example.invalid`);
    await sheet.locator('input[name="role_id"]').nth(1).check();
  };
  const names = (username: string) => query<{ last_name: string }>(`select last_name from public.users where username = $1`, [username]);

  await fill(`${tag}a`);
  await sheet.getByRole("button", { name: /Sign-in/ }).click();
  await page.route("**/settings/users*", async (r) => { if (r.request().method() !== "POST") return r.continue(); await r.fetch(); await r.abort(); });
  await add.click();
  await expect(sheet.getByRole("alert")).toContainText("look at the list");
  await page.unroute("**/settings/users*");
  await sheet.getByRole("button", { name: /Details/ }).click();
  await sheet.getByLabel("Last name (optional)").fill("After");
  await sheet.getByRole("button", { name: /Sign-in/ }).click();
  await add.click();
  await expect(sheet.getByRole("alert")).toContainText(/taken|already/i);
  await expect(sheet.getByRole("alert")).not.toContainText("connection");
  expect(await names(`${tag}a`)).toEqual([{ last_name: "Before" }]);
  await sheet.getByRole("button", { name: /Details/ }).click();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: /^Add / }).first().click();
  await expect(sheet.getByLabel("First name")).toBeVisible();
  await expect(sheet.getByRole("alert"), "a new form does not start with the old refusal").toHaveCount(0);
  await page.reload();

  await fill(`${tag}b`);
  await sheet.getByRole("button", { name: "Where they work" }).click();
  const where = sheet.locator(`input[type="checkbox"][value="${desk!.id}"]`);
  if (!(await where.isVisible())) await sheet.getByRole("checkbox", { name: /Service Centre/ }).first().check();
  await where.check();
  await sheet.getByRole("button", { name: /Sign-in/ }).click();
  await query(`update public.counters set deleted_at = now() where id = $1`, [desk!.id]);
  await add.click();
  await expect(sheet.getByRole("status").filter({ hasText: "is added, but not finished" })).toBeVisible();
  await expect(add).toHaveCount(0);
  await sheet.getByRole("button", { name: "Details" }).click();
  await sheet.getByRole("button", { name: "Close", exact: true }).last().click();
  expect(await names(`${tag}b`)).toHaveLength(1);
  await expect(page.getByRole("main").getByText(`${tag}b`).first(), "the list shows the one that was added").toBeVisible();
});
