import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("a front desk user signs in and lands on their counter", async ({ page }) => {
  await signIn(page, "demo-reception");
  await page.screenshot({ path: "test-results/after-sign-in.png" });
  await expect(page.getByText("Reception").first()).toBeVisible();
});
