import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

/**
 * 09 §1 second organisation: "Demo Branch Bank" uses Branch, Teller, Ticket and Window
 * with no code change. Its front desk sees those words, never the demo centre's or the
 * generic ones.
 */
test("a second organisation sees its own words", async ({ page }) => {
  await signIn(page, "demo-bank-desk");
  await expect(page.getByTestId("front-desk")).toBeVisible();
  const body = page.locator("body");
  await expect(body).toContainText(/\bticket\b/i);
  await expect(body).toContainText("Tellers now");
  await expect(body).toContainText("Main Branch");
  for (const word of [/advisor/i, /provider/i, /\btoken/i, /centre/i, /\{[A-Za-z_.]+\}/]) await expect(body).not.toContainText(word);
});
