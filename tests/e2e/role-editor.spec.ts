import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

/**
 * New role in two steps (LBIT v4.1 §6.3, D-0151): Details, then Access. Ticking Export on a
 * report ticks its View (Auto-View); the saved role holds exactly those keys. Cancel with
 * changes asks before leaving. Screenshots go to test-results/screens for the pull request.
 */
test("create a role in two steps with one report", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1366, height: 900 });
  const email = "demo-owner@example.invalid";
  const device = await trustThisBrowser(email);
  await page.context().addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
  await signIn(page, "demo", email);
  const shot = (name: string) => page.screenshot({ path: `test-results/screens/role-${name}.png`, fullPage: true });

  // Cancel with changes asks first.
  await page.goto("/settings/roles?role=new");
  await page.getByLabel("Role name").fill("Will be discarded");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog", { name: "Discard changes?" })).toBeVisible();
  await page.getByRole("button", { name: "Keep editing" }).click();

  const name = `E2E reader ${Date.now().toString(36)}`;
  await page.getByLabel("Role name").fill(name);
  await shot("1-details");
  await page.getByRole("button", { name: "Proceed" }).click();

  await expect(page.getByText("Full access to all reports")).toBeVisible();
  await expect(page.getByText("New reports are off until you give access here.")).toBeVisible();
  await page.getByRole("checkbox", { name: "Wait time: Export" }).check();
  await expect(page.getByRole("checkbox", { name: "Wait time: View" })).toBeChecked();
  await page.getByRole("checkbox", { name: "Live view: View" }).check();
  await expect(page.getByText(/^3 of \d+ permissions$/).first()).toBeVisible();
  await shot("2-access");

  await page.getByRole("button", { name: "Proceed" }).click();
  await expect(page).toHaveURL(/role=[0-9a-f-]{36}/);

  const db = new Client({ connectionString: E2E.dbUrl });
  await db.connect();
  try {
    const r = await db.query(
      `select array_agg(rp.permission_key order by rp.permission_key) k from public.roles r join public.role_permissions rp on rp.role_id = r.id where r.name = $1`,
      [name],
    );
    expect(r.rows[0].k).toEqual(["live.view", "reports.wait.export", "reports.wait.view"]);
  } finally {
    await db.end();
  }
});

/** On a slow device people type before the page's script runs. What they typed counts all the same. */
test("a role name typed while the page still loads is kept, and Cancel asks first", async ({ page }) => {
  const email = "demo-owner@example.invalid";
  const device = await trustThisBrowser(email);
  await page.context().addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
  await signIn(page, "demo", email);

  let letScriptsRun = () => {};
  const typed = new Promise<void>((resolve) => { letScriptsRun = resolve; });
  await page.route("**/_next/static/**/*.js", async (route) => { await typed; await route.continue(); });
  await page.goto("/settings/roles?role=new", { waitUntil: "commit" });
  await page.getByLabel("Role name").fill("Typed early");
  // A slow device, and somebody who presses again and again while the page gets ready. The button does
  // nothing until then; the first press that counts must ask, not leave.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
  const cancel = (await page.getByRole("button", { name: "Cancel" }).boundingBox())!;
  letScriptsRun();
  const question = page.getByRole("dialog", { name: "Discard changes?" });
  for (let i = 0; i < 100 && !(await question.isVisible()) && page.url().includes("role=new"); i++) {
    await page.mouse.click(cancel.x + cancel.width / 2, cancel.y + cancel.height / 2);
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await page.waitForTimeout(1_000); // the last presses are handled, and a page that wants to leave has left
  await expect(page).toHaveURL(/role=new/);
  // One of the last presses may have landed beside the question and closed it.
  if (!(await question.isVisible())) await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(page.getByLabel("Role name")).toHaveValue("Typed early");
});
