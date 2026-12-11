import { expect, test } from "@playwright/test";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

/**
 * Settings rows never show raw JSON or enum keys (D-0141): every Rule Settings screen (D-0155),
 * at both levels, has no free JSON box and no stored key. The nightly checkout switch is on by
 * default. Screenshots go to test-results/screens for the pull request.
 */
const RULE_SCREENS = [
  ["general-rules", "General Rules"], ["data-retention", "Data Retention"], ["queue-rules", "Queue Rules"],
  ["prompts-and-warnings", "Prompts and Warnings"], ["checkout-rules", "Checkout Rules"], ["booking-rules", "Booking Rules"],
] as const;

test("Rule Settings show switches and plain names, never raw values", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1366, height: 900 });
  const email = "demo-owner@example.invalid";
  const device = await trustThisBrowser(email);
  await page.context().addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
  await signIn(page, "demo", email);

  for (const scope of ["organisation", "location"] as const) {
    for (const [id, title] of RULE_SCREENS) {
      await page.goto(`/settings/${id}?scope=${scope}`);
      await expect(page.getByRole("heading", { name: title }).first()).toBeVisible();
      const main = page.locator("main");
      await expect(main.locator("textarea")).toHaveCount(0);
      await expect(main).not.toContainText("all_types");
      await expect(main).not.toContainText(/\{"|\["|"\]|"\}/);
    }
  }

  // The old Day rules link opens Queue Rules.
  await page.goto("/settings/rules");
  await expect(page).toHaveURL(/\/settings\/queue-rules/);
  await page.goto("/settings/queue-rules?scope=location");
  await expect(async () => { await page.getByRole("group", { name: /Create .* of each type/ }).scrollIntoViewIfNeeded({ timeout: 2_000 }); }).toPass({ timeout: 15_000 });
  await page.screenshot({ path: "test-results/screens/queue-rules-counter-types.png" });
  await page.goto("/settings/checkout-rules?scope=location");
  const nightly = page.getByRole("switch", { name: /at 11:59 PM/ });
  await expect(nightly).toBeChecked();
  await page.screenshot({ path: "test-results/screens/checkout-rules-nightly.png" });
  await page.goto("/settings/booking-rules?scope=organisation");
  await expect(async () => { await page.getByText("Example:").scrollIntoViewIfNeeded({ timeout: 2_000 }); }).toPass({ timeout: 15_000 });
  await page.screenshot({ path: "test-results/screens/booking-rules-organisation.png" });
  await page.screenshot({ path: "test-results/screens/settings-menu.png", clip: { x: 0, y: 0, width: 1366, height: 900 } });
});
