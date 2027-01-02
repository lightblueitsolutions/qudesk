import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

/** Bookings from a list (D-0387), and the settings of one counter and one pipeline on their own forms (D-0385). */
async function db<T extends object>(sql: string, args: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try { return (await c.query<T>(sql, args)).rows; } finally { await c.end(); }
}
const owner = "demo-owner@example.invalid";
test.beforeEach(async ({ page }) => {
  await page.context().addCookies([{ name: "qd_device", value: await trustThisBrowser(owner), url: E2E.appUrl }]);
  await signIn(page, "demo", owner);
});

test("a list with mistakes: they are shown, the rest is booked after the consent question, and each message is a click", async ({ page }) => {
  // The location staff land on after signing in, and one of its shifts in the next days with room for ten more.
  await page.goto("/bookings/list");
  const location = await page.locator("input[name=location_id]").getAttribute("value");
  const [s] = await db<{ id: string; date: string; name: string; start: string }>(
    `select s.id, s.business_date::text date, p.name, to_char(s.starts_at at time zone private.location_tz(s.location_id), 'HH24:MI') start
     from public.shifts s join public.providers p on p.id = s.provider_id
     where s.location_id = $1 and s.status = 'active' and s.business_date > private.business_date(s.location_id)
       and (s.prebook_cap is null or s.prebook_cap - private.shift_booked_count(s.id) >= 10) order by s.starts_at limit 1`, [location]);
  const count = async () => (await db<{ n: number }>(`select count(*)::int n from public.bookings where shift_id = $1`, [s!.id]))[0]!.n;
  const before = await count();
  const tag = String(Date.now()).slice(-6);
  const line = (n: number, over: Partial<Record<"mobile" | "name" | "date", string>> = {}) => [over.mobile ?? `98${tag}${String(n).padStart(2, "0")}`, over.name ?? `List ${tag} ${n}`, over.date ?? s!.date, s!.name, s!.start].join(",");
  const sheet = (rows: string[]) => ({ name: "list.csv", mimeType: "text/csv", buffer: Buffer.from(["Mobile,Name,Date,Provider,Shift start", ...rows].join("\r\n")) });

  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByLabel("Sheet").setInputFiles(sheet([line(1), line(2, { mobile: "98250" }), line(3), line(4, { date: "someday" }), line(5)]));
  await page.getByRole("button", { name: "Check the list" }).click();
  await expect(page.getByRole("status")).toContainText("3 rows can be booked. 2 rows have a mistake.");
  await expect(page.getByTestId("list-wrong").getByRole("row").nth(1)).toContainText("The mobile number is not complete.");
  await expect(page.getByTestId("list-wrong").getByRole("row").nth(2)).toContainText("The date is missing or cannot be read.");
  expect(await count()).toBe(before);
  const confirm = page.getByTestId("list-book");
  await expect(confirm).toBeDisabled();
  await page.getByLabel(/^Yes, everybody agreed/).check();
  await page.screenshot({ path: "test-results/screens/list-checked-1366.png", fullPage: true });
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.screenshot({ path: "test-results/screens/list-checked-360.png", fullPage: true });
  await confirm.click();

  // On a phone a row is a card and the line of headings is not drawn (D-0491): three bookings, three rows.
  await expect(page.getByTestId("booked-list").getByRole("row")).toHaveCount(3);
  expect(await count()).toBe(before + 3);
  await expect(page.getByText("0 of 3 messages opened in WhatsApp.")).toBeVisible();
  const send = page.getByRole("link", { name: "Send on WhatsApp" }).first();
  expect(await send.getAttribute("href")).toMatch(new RegExp(`^https://wa\\.me/9198${tag}01\\?text=`));
  // WhatsApp itself is not opened by the test: only that a press marks this one row.
  await page.evaluate(() => document.addEventListener("click", (e) => { if ((e.target as Element).closest('a[href^="https://wa.me/"]')) e.preventDefault(); }, true));
  await send.click();
  await expect(page.getByText("1 of 3 messages opened in WhatsApp.")).toBeVisible();
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.screenshot({ path: "test-results/screens/list-booked-1366.png", fullPage: true });
  await page.reload();
  await expect(page.getByText("1 of 3 messages opened in WhatsApp.")).toBeVisible();

  // The same sheet again: nobody is booked twice.
  await page.getByRole("link", { name: "Another list" }).click();
  await page.getByLabel("Sheet").setInputFiles(sheet([line(1), line(3), line(5)]));
  await page.getByRole("button", { name: "Check the list" }).click();
  await expect(page.getByRole("status")).toContainText("0 rows can be booked. 3 rows have a mistake.");
  await expect(page.getByTestId("list-wrong")).toContainText("is already booked for this");
});

test("a touchpoint is told on its own form whether it may book, and a pipeline what its slip shows", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const setting = async (key: string) => (await db<{ value: unknown }>(`select s.value from public.settings s join public.entities e on e.id = s.entity_id where e.slug = 'demo' and s.key = $1 and s.level in ('counter', 'pipeline')`, [key])).map((x) => x.value);
  await db(`delete from public.settings s using public.entities e where e.id = s.entity_id and e.slug = 'demo' and s.key in ('touchpoint.can_book', 'print.slip_template') and s.level in ('counter', 'pipeline')`);
  await page.goto("/settings/counters");
  await page.getByRole("row", { name: /Document check/ }).getByRole("button", { name: "Edit" }).click();
  await page.getByLabel(/^Book a .* for another day$/).uncheck();
  await page.screenshot({ path: "test-results/screens/touchpoint-form.png" });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => setting("touchpoint.can_book")).toEqual([false]);

  await page.goto("/settings/pipelines");
  await page.getByRole("button", { name: "Edit" }).first().click();
  await page.getByLabel(/^Name of the (?!.*[Pp]ipeline)/).uncheck();
  await page.screenshot({ path: "test-results/screens/pipeline-form.png" });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => setting("print.slip_template")).toEqual([{ pipeline: true, name: false, received: true, ready: true }]);
  await db(`delete from public.settings s using public.entities e where e.id = s.entity_id and e.slug = 'demo' and s.key in ('touchpoint.can_book', 'print.slip_template') and s.level in ('counter', 'pipeline')`);
});
