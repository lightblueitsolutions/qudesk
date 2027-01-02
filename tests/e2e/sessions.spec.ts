import { expect, test } from "@playwright/test";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

/**
 * Signed-in devices (v6.1 §5.5, D-0201): the Super Admin sees a staff member's device and
 * signs it out; the staff member's next page load lands on sign-in. The staff member also
 * sees their own devices in My profile.
 */
test("a Super Admin signs out a staff member's device", async ({ browser }) => {
  test.setTimeout(120_000);
  const staffCtx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const staff = await staffCtx.newPage();
  await signIn(staff, "demo-analyst");
  await staff.goto("/profile");
  const mine = staff.getByTestId("my-sessions");
  await expect(mine.getByText("This device")).toBeVisible();
  // Their User ID, for support only (D-0290).
  await expect(staff.getByText(/^User ID\s*[1-9][0-9]{7}/)).toBeVisible();

  const email = "demo-owner@example.invalid";
  const adminCtx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await adminCtx.addCookies([{ name: "qd_device", value: await trustThisBrowser(email), url: E2E.appUrl }]);
  const admin = await adminCtx.newPage();
  await signIn(admin, "demo", email);
  await admin.goto("/settings/users?view=sessions");
  const list = admin.getByTestId("sessions");
  const row = list.getByTestId("session-row").filter({ hasText: "Karthik Rao" }).first();
  await expect(row).toBeVisible();
  await admin.screenshot({ path: "test-results/screens/sessions.png" });
  await row.getByRole("checkbox").check();
  await list.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(list.getByText(/Signed out \d+ device/)).toBeVisible();

  await staff.goto("/profile");
  await expect(staff).toHaveURL(/\/sign-in/);
  await staffCtx.close();
  await adminCtx.close();
});
