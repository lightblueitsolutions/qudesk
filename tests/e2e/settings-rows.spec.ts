import { expect, test } from "@playwright/test";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

/**
 * Settings rows never show raw JSON or enum keys (D-0141): every group of Day rules, at both
 * levels, has no free JSON box and no stored key. The nightly checkout switch is on by
 * default. Screenshots go to test-results/screens for the pull request.
 */
test("Day rules show switches and plain names, never raw values", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1366, height: 900 });
  const email = "demo-owner@example.invalid";
  const device = await trustThisBrowser(email);
  await page.context().addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
  await signIn(page, "demo", email);

  for (const scope of ["organisation", "location"] as const) {
    await page.goto(`/settings/rules?scope=${scope}`);
    await expect(page.getByRole("heading", { name: "Day rules" }).first()).toBeVisible();
    await page.locator("main details").evaluateAll((ds) => ds.forEach((d) => { (d as HTMLDetailsElement).open = true; }));
    const main = page.locator("main");
    await expect(main.locator("textarea")).toHaveCount(0);
    await expect(main).not.toContainText("all_types");
    await expect(main).not.toContainText(/\{"|\["|"\]|"\}/);
    if (scope === "location") {
      const nightly = page.getByRole("switch", { name: /at 11:59 PM/ });
      await expect(nightly).toBeChecked();
      await page.getByRole("group", { name: /Create .* of each type/ }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: "test-results/screens/day-rules-counter-types.png" });
      await nightly.scrollIntoViewIfNeeded();
      await page.screenshot({ path: "test-results/screens/day-rules-nightly-checkout.png" });
    } else {
      await page.getByText("Example:").scrollIntoViewIfNeeded();
      await page.screenshot({ path: "test-results/screens/day-rules-organisation.png" });
    }
  }
});
