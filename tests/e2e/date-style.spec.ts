import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

/** Dates and date boxes follow the setting of the location, whatever the style of the computer (D-0330). */
test("a date is shown and typed in the style of the location", async ({ page }) => {
  const db = new Client({ connectionString: E2E.dbUrl });
  await db.connect();
  const set = (f: string | null) => db.query(`update public.locations set date_format = $1 where entity_id = (select id from public.entities where slug = 'demo') and deleted_at is null`, [f]);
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

    // Reports reload by themselves once both ends are dates.
    await page.goto("/reports/wait?period=custom&from=2026-12-01&to=2026-12-07");
    await page.getByTestId("date-from").fill("2/12/26");
    await page.getByTestId("date-from").press("Tab");
    await expect(page).toHaveURL(/from=2026-12-02/);
    await expect(page.getByText("02/12/2026")).toBeVisible();
  } finally {
    await set(before);
    await db.end();
  }
});
