import { expect, test } from "@playwright/test";
import { E2E } from "./env";
import { signIn, trustThisBrowser, withSecondLocation } from "./helpers";

/** Where a super admin starts (D-0329): on Today with one location, on the Central dashboard with two. */
test("a super admin starts on Today with one location, and on the Central dashboard with two", async ({ page }) => {
  const email = "demo-owner@example.invalid";
  const device = await trustThisBrowser(email);
  await page.context().addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
  await signIn(page, "demo", email);
  const compare = page.getByRole("navigation", { name: "Main menu" }).getByRole("link", { name: "Central dashboard" });
  for (const from of ["/", "/all"]) {
    await page.goto(from);
    await expect(page).toHaveURL(/\/today$/);
    await expect(page.getByRole("heading", { name: "Today", exact: true }).first()).toBeVisible();
  }
  await expect(compare).toHaveCount(0);

  await withSecondLocation(async () => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/all$/);
    await expect(page.getByTestId("central-compare")).toBeVisible();
    await expect(compare).toBeVisible();
  });
});
