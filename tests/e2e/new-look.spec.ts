import { expect, test, type Page } from "@playwright/test";
import { E2E } from "./env";
import { query, signIn, trustThisBrowser } from "./helpers";

/** Faults that the check of the new look found (D-0490): each was on the screen and no other test saw it. */
async function asOwner(page: Page, path: string) {
  const email = "demo-owner@example.invalid";
  const device = await trustThisBrowser(email);
  await page.context().addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
  await signIn(page, "demo", email);
  await page.goto(path);
}

test("the queues of a waiting area stand side by side", async ({ page }) => {
  const [hall] = await query<{ id: string }>("select h.id from public.halls h join public.entities e on e.id = h.entity_id and e.slug = 'demo' where h.deleted_at is null order by h.created_at limit 1");
  await asOwner(page, `/w/hall/${hall!.id}`);
  const columns = page.locator("section[id^='col-']");
  await expect(columns.nth(1)).toBeVisible();
  const [a, b] = [await columns.nth(0).boundingBox(), await columns.nth(1).boundingBox()];
  expect(b!.y).toBe(a!.y);
  expect(b!.x).toBeGreaterThanOrEqual(a!.x + a!.width);
});

test("the folded menu shows the links of a shut group too, and the top bar keeps everything in sight", async ({ page }) => {
  await asOwner(page, "/today");
  const links = page.getByTestId("sidebar").locator("a:visible");
  const all = await links.count();
  const counters = page.getByRole("button", { name: "Counters", exact: true });
  await counters.click();
  await expect(counters).toHaveAttribute("aria-expanded", "false");
  expect(await links.count()).toBeLessThan(all);
  await page.getByRole("button", { name: /^Collapse menu/ }).click();
  await expect(page.getByRole("button", { name: /^Expand menu/ })).toBeVisible();
  await expect(links).toHaveCount(all);
  await page.getByRole("button", { name: /^Expand menu/ }).click();
  await counters.click();
  for (const width of [768, 1024, 1100, 1280]) {
    await page.setViewportSize({ width, height: 768 });
    const bar = await page.locator(".qd-top").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(bar, `top bar at ${width}`).toBeLessThanOrEqual(0);
    expect((await page.getByTestId("page-title").boundingBox())!.width, `title at ${width}`).toBeGreaterThan(80);
  }
});

test("on a phone the menu of a row opens on the screen, and the keyboard walks through it and back", async ({ page }) => {
  await asOwner(page, "/settings/users");
  await page.setViewportSize({ width: 360, height: 740 });
  const dots = page.getByRole("button", { name: /^More for / }).first();
  await dots.click();
  const line = page.getByRole("menuitem", { name: "Activity" });
  await expect(line).toBeFocused();
  const box = (await page.getByRole("menu").boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Sessions" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dots).toBeFocused();

  const menu = page.getByRole("button", { name: "All settings" });
  await menu.click();
  await expect(page.getByTestId("settings-menu").locator("[aria-current]")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
});

test("another country alone can be saved, and Discard puts it back", async ({ page }) => {
  await asOwner(page, "/profile");
  const bar = page.locator(".qd-savebar");
  const code = page.locator("#profile-form input[name=phone_cc]");
  const was = await code.inputValue();
  await expect(bar.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await page.locator("#profile-form").getByRole("button", { name: "Change country" }).click();
  await page.getByLabel("Search a country or code").fill("France");
  await page.keyboard.press("Enter");
  await expect(code).toHaveValue("+33");
  await expect(bar.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await bar.getByRole("button", { name: "Discard" }).click();
  await expect(code).toHaveValue(was);
  await expect(bar.getByText("No changes")).toBeVisible();
});

test("the names to drag stay above the bar that saves the board", async ({ page }) => {
  await asOwner(page, "/shifts?view=week&date=2031-03-10");
  await page.getByTestId("board-provider").first().click();
  await page.getByTestId("board-place").last().click();
  await page.keyboard.press("Escape");
  const bar = page.getByTestId("board-confirm-bar");
  await expect(bar).toBeVisible();
  await page.getByTestId("workspace").evaluate((el) => el.scrollTo(0, 0));
  const top = (await bar.boundingBox())!.y;
  for (const name of await page.getByTestId("board-provider").all()) {
    const b = (await name.boundingBox())!;
    expect(b.y + b.height).toBeLessThanOrEqual(top);
  }
  await bar.getByRole("button", { name: "Discard" }).click();
});
