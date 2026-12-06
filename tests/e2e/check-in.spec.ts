import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

/**
 * Flow 03 §5.1 from the top bar (D-0120): Check in lists today's bookings at the location,
 * finds one by mobile, name or reference (the fixed start of today's reference is shown, not
 * typed), takes the number of people, and issues the token.
 */
test("check in a booking from the top bar", async ({ page }) => {
  await signIn(page, "demo-reception");
  await page.getByTestId("check-in-open").click();
  await expect(page.getByTestId("check-in-row").first().or(page.getByTestId("check-in-empty"))).toBeVisible();

  await page.getByTestId("check-in-mode-mobile").click();
  await expect(page.getByTestId("check-in-fixed")).toHaveText(/^\+\d+$/);
  await page.getByTestId("check-in-mode-reference").click();
  // The demo organisation's reference format is prefix "DS" with the date as MMDD.
  await expect(page.getByTestId("check-in-fixed")).toHaveText(/^DS-\d{4}-$/);

  const rows = page.getByTestId("check-in-row");
  if ((await rows.count()) === 0) return; // no bookings left today on this run
  const ref = (await rows.first().locator("span").first().innerText()).trim();
  await page.getByTestId("check-in-search").fill(ref.split("-").pop()!);
  await expect(rows.first()).toContainText(ref);
  await page.getByTestId("headcount").getByRole("button", { name: "One more" }).click();
  await expect(page.getByTestId("headcount-value")).toHaveText("2");
  await page.getByTestId("check-in-confirm").click();

  const tokenNumber = page.getByTestId("token-number");
  const overrun = page.getByTestId("overrun-check");
  const notOnShift = page.getByRole("button", { name: /is leaving$/ });
  await expect(tokenNumber.or(overrun).or(notOnShift)).toBeVisible();
  if (await notOnShift.isVisible()) return; // the booked provider is off shift: the switch dialog is shown instead (03 §5.1)
  if (await overrun.isVisible()) await page.getByRole("button", { name: /^Keep with/ }).click();
  await expect(tokenNumber).toBeVisible();
  await expect(page.getByText("People with this", { exact: false }).locator("..").getByText("2", { exact: true })).toBeVisible();
});
