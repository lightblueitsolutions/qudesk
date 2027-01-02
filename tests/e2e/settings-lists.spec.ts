import { expect, test, type Page } from "@playwright/test";
import { E2E } from "./env";
import { query, signIn, trustThisBrowser } from "./helpers";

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
  // A refused save says why and keeps every word that was typed.
  await page.getByRole("textbox", { name: "Last day (optional)" }).fill(`04/11/${nextYear}`);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("dialog[open]").getByText(/The last day|end date|before/i).first()).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Founders' Day");
  await expect(page.getByRole("checkbox", { name: /Service Centre/ }).first()).toBeChecked();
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
  await expect(page.getByTestId("holiday-preview")).toContainText(`21 Mar ${nextYear}`);
  await page.getByRole("button", { name: "Choose another file" }).click();
  await expect(page.getByTestId("holiday-preview")).toHaveCount(0);
  await page.locator('input[type="file"]').setInputFiles({ name: "h.csv", mimeType: "text/csv", buffer: Buffer.from(`name,starts_on,ends_on,repeats,applies_to\nSpring Day,21/03/${nextYear},,yes,All\n`) });
  await page.getByRole("button", { name: "Check the file" }).click();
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

test("Holidays: after a lost line a corrected save is saved, and a list is sent again (D-0484)", async ({ page }) => {
  await owner(page);
  await page.goto("/settings/holidays");
  const list = page.getByTestId("holiday-list");
  const open = (button: string, shows: () => ReturnType<Page["getByLabel"]>, within: Page | ReturnType<Page["getByRole"]> = page) => expect(async () => {
    await within.getByRole("button", { name: button }).first().click();
    await expect(shows()).toBeVisible({ timeout: 1_000 });
  }).toPass();
  const name = page.getByLabel("Name", { exact: true });
  const save = page.getByRole("button", { name: "Save", exact: true });
  await open("Add holiday", () => name);
  await name.fill("Lost Day");
  await page.getByRole("textbox", { name: "First day" }).fill(`07/11/${nextYear}`);
  await save.click();
  const row = list.getByRole("row", { name: /Lost Day/ });
  await expect(row).toBeVisible();

  // The save arrives, its answer does not. The name is corrected, and the second save must be the corrected one.
  await open("Edit", () => name, row);
  await page.route("**/settings/holidays*", async (r) => { if (r.request().method() !== "POST") return r.continue(); await r.fetch(); await r.abort(); });
  await name.fill("Lost Day one");
  await save.click();
  await expect(page.locator("dialog[open]").getByRole("alert")).toContainText("The connection was lost");
  await page.unroute("**/settings/holidays*");
  await name.fill("Lost Day two");
  await save.click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(list.getByRole("row", { name: /Lost Day two/ })).toBeVisible();
  await open("Edit", () => page.getByLabel("Name", { exact: true }), list.getByRole("row", { name: /Lost Day two/ }));
  await page.getByRole("button", { name: "Remove holiday" }).click();
  await expect(list).not.toContainText("Lost Day");

  await page.getByRole("button", { name: "Upload a list" }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: "h.csv", mimeType: "text/csv", buffer: Buffer.from(`name,starts_on,ends_on,repeats,applies_to\nLine Day,22/03/${nextYear},,no,All\n`) });
  await page.getByRole("button", { name: "Check the file" }).click();
  await expect(page.getByTestId("holiday-preview")).toContainText("Line Day");
  await page.route("**/settings/holidays*", async (r) => { if (r.request().method() !== "POST") return r.continue(); await r.fetch(); await r.abort(); });
  await page.getByRole("button", { name: "Save these" }).click();
  await expect(page.locator("dialog[open]").getByRole("alert")).toContainText("The connection was lost");
  await expect(page.getByTestId("holiday-preview")).toContainText("Line Day");
  await page.unroute("**/settings/holidays*");
  await page.getByRole("button", { name: "Save these" }).click();
  await expect(list.getByRole("row", { name: /Line Day/ })).toHaveCount(1);
  await open("Edit", () => page.getByLabel("Name", { exact: true }), list.getByRole("row", { name: /Line Day/ }));
  await page.getByRole("button", { name: "Remove holiday" }).click();
  await expect(list).not.toContainText("Line Day");
});

test("Counters: a save that was refused half way is finished by the next press, and adds one counter (D-0484)", async ({ page }) => {
  await owner(page);
  const name = `Half ${Date.now() % 100000}`;
  const made = () => query<{ id: string; name: string; type: string }>(`select c.id, c.name, c.type from public.counters c join public.entities e on e.id = c.entity_id and e.slug = 'demo' where c.name like $1`, [`${name}%`]);
  // A waiting area that somebody else takes away while this form is open.
  const [hall] = await query<{ id: string }>(`insert into public.halls (entity_id, location_id, name) select e.id, l.id, $1 from public.entities e join public.locations l on l.entity_id = e.id and l.deleted_at is null where e.slug = 'demo' order by l.created_at limit 1 returning id`, [`Hall of ${name}`]);
  await page.goto("/settings/counters");
  const box = page.getByLabel("Name", { exact: true });
  await expect(async () => { await page.getByRole("button", { name: /^Add / }).first().click(); await expect(box).toBeVisible({ timeout: 1_000 }); }).toPass();
  const sheet = page.locator("dialog[open]"), save = page.getByRole("button", { name: "Save", exact: true });
  await box.fill(name);
  const tick = sheet.locator(`input[name="desk_hall_ids"][value="${hall!.id}"]`);
  await tick.check();
  await save.click();
  await expect(sheet.getByRole("alert")).toBeVisible();
  expect(await made(), "only an entry counter runs waiting areas: refused before anything is saved").toEqual([]);
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: /^Add / }).first().click();
  await expect(box).toHaveValue("");
  await expect(sheet.getByRole("alert"), "a new form does not start with the old refusal").toHaveCount(0);
  await box.fill(name);
  await tick.check();
  await sheet.locator('select[name="type"]').selectOption("front_desk");
  await query(`update public.halls set deleted_at = now() where id = $1`, [hall!.id]);
  await save.click();
  await expect.poll(async () => (await made()).length).toBe(1);
  await expect(sheet.getByRole("alert")).toBeVisible();
  await expect(sheet.getByRole("status")).toContainText("It is added already, but not finished");
  await expect(page.getByRole("row", { name: new RegExp(name) }), "the list behind the form shows it").toHaveCount(1);
  await expect(tick, "the form was read again too: that waiting area is no choice any more").toHaveCount(0);
  await box.fill(`${name} desk`);
  await save.click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  const after = await made();
  expect(after.map((c) => [c.name, c.type])).toEqual([[`${name} desk`, "front_desk"]]);
  await query(`update public.counters set deleted_at = now() where id = $1`, [after[0]!.id]);
});

test("Printing: a refused save keeps the text, and Save stays live (D-0484)", async ({ page }) => {
  await owner(page);
  await page.goto("/settings/locations");
  await page.getByRole("link", { name: "Open", exact: true }).first().click();
  await page.getByRole("link", { name: "Printing", exact: true }).click();
  const top = page.getByLabel("Text at the top"), link = page.getByLabel("QR code opens this link");
  await expect(top).toBeVisible();
  await page.waitForLoadState("networkidle");
  await top.fill("Kept text");
  await link.fill("http://not-safe.example");
  const save = page.getByRole("button", { name: "Save changes" });
  await save.click();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await expect(top).toHaveValue("Kept text");
  await expect(link).toHaveValue("http://not-safe.example");
  await expect(save).toBeEnabled();
});

test("Reasons: one added in Settings is offered where a booking is cancelled, and is put out of use (D-0462)", async ({ page }) => {
  await owner(page);
  await page.goto("/settings/reasons");
  const list = page.getByTestId("reasons-cancel_booking");
  await expect(list.getByRole("row").last()).toContainText("Other");
  await expect(async () => {
    await page.getByRole("button", { name: "Add reason" }).click();
    await expect(page.getByLabel("Used for")).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await page.getByLabel("Used for").selectOption({ label: "Cancel a booking" });
  await page.getByRole("textbox", { name: /^Reason/ }).fill("Moved to another town");
  await page.screenshot({ path: "test-results/screens/reason-add.png" });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const row = list.getByRole("row", { name: /Moved to another town/ });
  await expect(row).toContainText("All ");
  await page.screenshot({ path: "test-results/screens/reasons.png", fullPage: true });

  await page.goto("/bookings");
  const booking = page.getByTestId("bookings-table").getByRole("row").filter({ hasText: "Desk" }).filter({ hasNotText: "Arrived" }).first();
  // The first day in the coming two weeks with a booking that has not arrived.
  for (let i = 1; i < 15 && !(await booking.isVisible()); i++) await page.goto(`/bookings?date=${new Date(Date.now() + i * 86_400_000).toISOString().slice(0, 10)}`);
  await expect(async () => {
    await booking.click();
    await expect(page.getByRole("button", { name: "Cancel booking" })).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await page.getByRole("button", { name: "Cancel booking" }).click();
  const pick = page.getByTestId("reason-pick");
  await expect(pick.getByRole("button").last()).toHaveText("Other");
  const go = page.getByRole("button", { name: "Cancel booking" }).last();
  await expect(go).toBeDisabled();
  await pick.getByRole("button", { name: "Moved to another town" }).click();
  await expect(go).toBeEnabled();
  await page.screenshot({ path: "test-results/screens/reason-pick.png" });

  await page.goto("/settings/reasons?q=moved");
  await expect(async () => {
    await row.getByRole("button", { name: "Edit" }).click();
    await expect(page.getByRole("button", { name: /inactive/i })).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await page.getByRole("button", { name: /inactive/i }).click();
  await expect(row).toHaveCount(0);
  await page.goto("/settings/reasons?show=inactive");
  await expect(page.getByTestId("inactive-list")).toContainText("Moved to another town");
  const inactive = page.getByTestId("inactive-list").getByRole("listitem").filter({ hasText: "Moved to another town" });
  await inactive.getByRole("button", { name: "Reactivate" }).click();
  await expect(page.getByRole("status").filter({ hasText: /\S/ }).first()).toBeVisible(); // said, although the row with the button is gone
  await expect(inactive).toHaveCount(0);
  await page.goto("/settings/reasons?q=moved");
  await expect(async () => {
    await row.getByRole("button", { name: "Edit" }).click();
    await expect(page.getByRole("button", { name: /inactive/i })).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await page.getByRole("button", { name: /inactive/i }).click();
  await expect(row).toHaveCount(0);
  await page.goto("/settings/reasons?show=inactive");
  await inactive.getByRole("button", { name: "Delete for good" }).click();
  await expect(page.getByText("Moved to another town")).toHaveCount(0);
});

test("Letterhead: a branch changes one part of its own, sees it at once, and goes back to the organisation's (D-0463)", async ({ page }) => {
  await owner(page);
  await page.goto("/settings/letterhead");
  const list = page.getByTestId("letterheads");
  await expect(list.getByRole("row").nth(1)).toContainText("letterhead");
  const branch = list.getByRole("row", { name: /Central/ });
  await branch.getByRole("link", { name: "Edit" }).click();
  const preview = page.getByTestId("letterhead-preview");
  await expect(preview).toContainText("012");
  const line = `Reg. no. ${Date.now()}`;
  await expect(async () => {
    await page.getByLabel("Your own lines at the top (optional)").fill(line);
    await expect(preview).toContainText(line, { timeout: 1_000 });
  }).toPass();
  await page.getByRole("radio", { name: "Left" }).check();
  await page.screenshot({ path: "test-results/screens/letterhead.png" });
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved. Every screen shows the change now.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Use the organisation's letterhead" })).toBeVisible();
  await page.goto("/settings/letterhead?show=own");
  await expect(branch).toContainText(/parts? of its own/);
  await page.screenshot({ path: "test-results/screens/letterheads.png" });
  await branch.getByRole("link", { name: "Edit" }).click();
  const back = page.getByRole("button", { name: "Use the organisation's letterhead" });
  await expect(back).toBeVisible();
  await back.click();
  await expect(back).toBeHidden();
  await expect(preview).not.toContainText(line);
});
