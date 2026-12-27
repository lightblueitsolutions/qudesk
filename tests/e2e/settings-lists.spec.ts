import { expect, test, type Page } from "@playwright/test";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

/** The Settings lists of milestone 11 (v8.1 §8.10 to §8.14), as the Super Admin of the demo centre. */
const EMAIL = "demo-owner@example.invalid";
async function owner(page: Page) {
  await page.context().addCookies([{ name: "qd_device", value: await trustThisBrowser(EMAIL), url: E2E.appUrl }]);
  await signIn(page, "demo", EMAIL);
}
const nextYear = new Date().getUTCFullYear() + 1;

test("Holidays: add one for a chosen branch, find it, upload a list after a look, take one away (D-0460)", async ({ page }) => {
  await owner(page);
  await page.goto("/settings/holidays");
  const list = page.getByTestId("holiday-list");
  await expect(async () => {
    await page.getByRole("button", { name: "Add holiday" }).click();
    await expect(page.getByLabel("Name", { exact: true })).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await expect(page.getByRole("checkbox", { name: /Service Centre/ }).first()).toBeHidden();
  await page.getByRole("radio", { name: /^Selected/ }).check();
  await page.getByRole("checkbox", { name: /Service Centre/ }).first().check();
  await page.getByLabel("Name", { exact: true }).fill("Founders' Day");
  await page.getByRole("textbox", { name: "First day" }).fill(`05/11/${nextYear}`);
  await page.getByRole("textbox", { name: "Last day (optional)" }).fill(`06/11/${nextYear}`);
  await page.screenshot({ path: "test-results/screens/holiday-add.png" });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const row = list.getByRole("row", { name: /Founders' Day/ });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("All ");

  // A list from a file: looked at first, saved with the second press.
  await page.getByRole("button", { name: "Upload a list" }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: "h.csv", mimeType: "text/csv", buffer: Buffer.from(`name,starts_on,ends_on,repeats,applies_to\nSpring Day,21/03/${nextYear},,yes,All\nQuiet Day,${nextYear}-04-02,,no,NOWHERE\n`) });
  await page.getByRole("button", { name: "Check the file" }).click();
  await expect(page.getByText("Nothing was saved.")).toBeVisible();
  await expect(page.getByRole("cell", { name: "applies_to", exact: true })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({ name: "h.csv", mimeType: "text/csv", buffer: Buffer.from(`name,starts_on,ends_on,repeats,applies_to\nSpring Day,21/03/${nextYear},,yes,All\n`) });
  await page.getByRole("button", { name: "Check the file" }).click();
  await expect(page.getByTestId("holiday-preview")).toContainText("Spring Day");
  await expect(list).not.toContainText("Spring Day");
  await page.getByRole("button", { name: "Save these" }).click();
  await expect(list.getByRole("row", { name: /Spring Day.*Every year/ })).toBeVisible();

  await page.getByRole("searchbox", { name: "Search holidays" }).fill("founders");
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(list).not.toContainText("Spring Day");
  await page.screenshot({ path: "test-results/screens/holidays.png" });
  await expect(async () => {
    await row.getByRole("button", { name: "Edit" }).click();
    await expect(page.getByRole("button", { name: "Remove holiday" })).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await page.getByRole("button", { name: "Remove holiday" }).click();
  await expect(list).toContainText("Nothing found.");
  // Leaves the list as it was.
  await page.goto("/settings/holidays?q=spring");
  await expect(async () => {
    await list.getByRole("button", { name: "Edit" }).first().click();
    await expect(page.getByRole("button", { name: "Remove holiday" })).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await page.getByRole("button", { name: "Remove holiday" }).click();
  await expect(list).not.toContainText("Spring Day");
});
