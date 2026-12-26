import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

/** Dates and date boxes follow the setting of the location, whatever the style of the computer (D-0330). */
test("a date is shown and typed in the style of the location", async ({ page }) => {
  const db = new Client({ connectionString: E2E.dbUrl });
  await db.connect();
  const set = (f: string | null) => db.query(`update public.locations set date_format = $1 where entity_id = (select id from public.entities where slug = 'demo') and deleted_at is null`, [f]);
  const aiSwitch = (on: boolean) => db.query(`update public.users set ai_switched_on = $1 where username = 'demo' and entity_id = (select id from public.entities where slug = 'demo')`, [on]);
  const before = (await db.query(`select l.date_format f from public.locations l join public.entities e on e.id = l.entity_id where e.slug = 'demo' and l.deleted_at is null limit 1`)).rows[0].f as string | null;
  try {
    await set("DD/MM/YYYY");
    const email = "demo-owner@example.invalid";
    const device = await trustThisBrowser(email);
    await page.context().addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
    await signIn(page, "demo", email);
    await page.goto("/bookings?date=2026-12-07");
    await expect(page.getByText(/ for Mon, 07\/12\/2026/)).toBeVisible();
    const box = page.getByTestId("date-date");
    await expect(box).toHaveValue("07/12/2026");

    // Not a date: the form stays where it is.
    await box.fill("31/02/2026");
    await box.press("Enter");
    await expect(box).toHaveJSProperty("validationMessage", "Write the date like 31/12/2026.");
    expect(new URL(page.url()).searchParams.get("date")).toBe("2026-12-07");
    // Typed in a shorter way: the page gets the same date.
    await box.fill("8.12.26");
    await box.press("Enter");
    await expect(page).toHaveURL(/[?&]date=2026-12-08/);
    await expect(page.getByTestId("date-date")).toHaveValue("08/12/2026");

    // While booking: a date that is none is said aloud, and the booking can't go to the date from before.
    await page.getByRole("button", { name: /^Book / }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByTestId("book-mobile").fill(`9000${String(Date.now()).slice(-6)}`);
    await dialog.getByTestId("book-name").fill("Meera Test");
    await dialog.getByRole("button", { name: /^\w{3}, \d\d\/\d\d$/ }).first().click();
    await dialog.getByTestId("book-provider").first().click();
    await expect(dialog.getByTestId("confirm-booking")).toBeEnabled();
    await dialog.getByRole("textbox", { name: "Pick date", exact: true }).fill("31/02/2027");
    await expect(dialog.getByTestId("confirm-booking")).toBeDisabled();
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("alert")).toHaveText("Write the date like 31/12/2026.");
    // The day button takes the place of what was typed; an emptied box is no date either.
    await dialog.getByRole("button", { name: /^\w{3}, \d\d\/\d\d$/, pressed: true }).click();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect(dialog.getByTestId("confirm-booking")).toBeEnabled();
    await dialog.getByRole("textbox", { name: "Pick date", exact: true }).fill("");
    await expect(dialog.getByTestId("confirm-booking")).toBeDisabled();
    await page.keyboard.press("Escape");

    // A box is called by its own name, and an address that holds no date is an empty box, not a fault.
    // This page has its boxes once the person's own AI switch is on (D-0420).
    await aiSwitch(true);
    await page.goto("/profile/ai-assistant?from=abc&to=2026-13-40");
    await expect(page.getByRole("textbox", { name: "From", exact: true })).toHaveValue("");
    await expect(page.getByRole("textbox", { name: "To", exact: true })).toHaveValue("");

    // Reports reload by themselves once both ends are dates.
    await page.goto("/reports/wait?period=custom&from=2026-12-01&to=2026-12-07");
    await page.getByTestId("date-from").fill("2/12/26");
    await page.getByTestId("date-from").press("Tab");
    await expect(page).toHaveURL(/from=2026-12-02/);
    await expect(page.getByText("02/12/2026")).toBeVisible();
  } finally {
    await aiSwitch(false);
    await set(before);
    await db.end();
  }
});
