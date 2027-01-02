import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

/**
 * Flow 03 §4 and §5: the front desk issues a walk-in for Arjun; Arjun calls it at Desk 1.
 * Runs on the demo organisation, so every word on screen is its relabelled word.
 */
test("walk-in at reception, called at the advisor's desk", async ({ browser }) => {
  const mobile = `9000${String(Date.now()).slice(-6)}`;
  const desk = await (await browser.newContext()).newPage();
  await signIn(desk, "demo-reception");
  await desk.getByRole("button", { name: "Walk-in", exact: true }).click();
  await desk.getByTestId("walkin-mobile").fill(mobile);
  await expect(desk.getByTestId("walkin-name")).toBeVisible();
  await desk.getByTestId("walkin-name").fill("Meera Test");
  await desk.getByTestId("walkin-provider").filter({ hasText: "Arjun" }).click();
  // Repeat runs on the same day fill Arjun's soft walk-in limit; the desk then gives a reason (03 §4).
  const overLimit = desk.getByText(/over its limit/);
  if (await overLimit.isVisible().catch(() => false)) await desk.getByRole("button", { name: "Urgent" }).click();
  await desk.getByTestId("issue-token").click();
  // Near the end of the business day the shift is short, so the overrun check (03 §5.3) may ask
  // first; the desk keeps the visitor with Arjun, as it would at the counter.
  const tokenNumber = desk.getByTestId("token-number");
  const overrun = desk.getByTestId("overrun-check");
  await expect(tokenNumber.or(overrun)).toBeVisible();
  if (await overrun.isVisible()) await desk.getByRole("button", { name: /^Keep with/ }).click();
  const token = (await tokenNumber.innerText()).trim();
  expect(token).toMatch(/^\d+$/);
  // The visitor's name never shows on the token screen's number, and the mobile is masked.
  await expect(desk.getByText(mobile)).toHaveCount(0);
  await desk.getByTestId("token-done").click();

  const adv = await (await browser.newContext()).newPage();
  await signIn(adv, "demo-arjun");
  await adv.getByRole("link", { name: /Desk 1/ }).first().click();
  await expect(adv.getByTestId("provider-screen")).toBeVisible();
  // Earlier runs may have left people waiting; call until this token is the current one.
  const callNext = adv.getByRole("button", { name: "Finish and call next", exact: true });
  const bigNext = adv.getByTestId("big-action").filter({ hasText: /^(Finish and call|Call) next/ });
  for (let i = 0; i < 40; i++) {
    const current = (await adv.getByTestId("current-token").innerText()).trim();
    if (current === token) break;
    const before = current;
    if (await bigNext.isVisible().catch(() => false)) await bigNext.click();
    else await callNext.click();
    await expect(adv.getByTestId("current-token")).not.toHaveText(before);
  }
  await expect(adv.getByTestId("current-token")).toHaveText(token);

  // With a stopwatch running, a device whose own clock is five minutes off wakes the page as the server drew it (D-0472).
  const faults: string[] = [];
  adv.on("pageerror", (e) => faults.push(e.message.slice(0, 160)));
  await adv.clock.install({ time: Date.now() + 300_000 });
  await adv.reload();
  await adv.waitForLoadState("networkidle");
  expect(faults).toEqual([]);

  // Finish: the visitor is done and nobody else is called (D-0300).
  await adv.getByRole("button", { name: "Finish", exact: true }).click();
  await expect(adv.getByTestId("current-token")).toHaveText("—");
  await adv.getByRole("button", { name: /^More: .*served today/ }).click();
  await expect(adv.getByRole("region", { name: "Served today" }).getByText(token, { exact: true })).toBeVisible();
});
