import { expect, test } from "@playwright/test";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

/**
 * Shifts board (D-0122, D-0123): a manager saves a shift time, places a provider on it with
 * the keyboard alone (pick, place, Confirm), then removes the shift with a reason. A week far
 * ahead is used, so no generated pattern shift is in the way.
 */
test("place a provider on a shift time and remove it again", async ({ page }) => {
  test.setTimeout(120_000);
  const email = "demo-owner@example.invalid";
  const device = await trustThisBrowser(email);
  await page.context().addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
  await signIn(page, "demo", email);
  await page.goto("/shifts?view=week&date=2031-03-03");
  const board = page.getByTestId("shift-board");
  await expect(board).toBeVisible();

  // A shift time with default limits; saving the same time twice on a rerun is refused, which is fine.
  await page.getByTestId("shift-more").click();
  await page.getByTestId("shift-times-open").click();
  await page.getByTestId("shift-time-add").click();
  const row = page.getByTestId("shift-time-row").last();
  await row.getByLabel("Name").fill("Late");
  await row.getByLabel("From").fill("19:00");
  await row.getByLabel("To").fill("22:00");
  await row.getByLabel("Pre-book limit", { exact: true }).fill("12");
  await row.getByTestId("shift-time-save").click();
  await expect(row.getByText(/Saved\.|already has/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(board.getByText("Late", { exact: true })).toBeVisible();

  const before = await board.getByTestId("board-shift").count();
  const provider = page.getByTestId("board-provider").first();
  await provider.focus();
  await page.keyboard.press("Enter");
  await expect(provider).toHaveAttribute("aria-pressed", "true");
  const place = page.getByTestId("board-place").last();
  await place.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("board-pending")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.getByTestId("board-confirm").click();
  await expect(page.getByText(/1 change saved/)).toBeVisible();
  await expect(board.getByTestId("board-shift")).toHaveCount(before + 1);

  await board.getByTestId("board-shift").last().getByRole("button", { name: /^Remove / }).click();
  // A reason is picked, not typed (D-0462); "Other" asks for a note as well.
  await expect(page.getByTestId("board-confirm")).toBeDisabled();
  await page.getByTestId("board-reason").getByRole("button", { name: "Other" }).click();
  await expect(page.getByTestId("board-confirm")).toBeDisabled();
  await page.getByTestId("board-reason").getByLabel("Note").fill("Test clean-up");
  await page.getByTestId("board-confirm").click();
  await expect(board.getByTestId("board-shift")).toHaveCount(before);
});
