import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";

/**
 * A visitor books from a phone (03 §4): a shift instead of a time (D-0380), and a robot check that
 * does not load says so and can be tried again (D-0382). The second test server has the test keys;
 * the script of the check is played by this test.
 */
const CODE = "E2EBOOK";
const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js*";

async function db<T extends object>(sql: string, args: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try { return (await c.query<T>(sql, args)).rows; } finally { await c.end(); }
}

test.beforeAll(() => db(
  `insert into public.booking_links (entity_id, location_id, label, code, active)
   select e.id, l.id, 'Website', $1, true from public.entities e join public.locations l on l.entity_id = e.id where e.slug = 'demo' order by l.created_at limit 1
   on conflict (code) do update set active = true`, [CODE]));

/** Answers as Cloudflare's script does: the token comes a moment after the check is drawn. */
const standIn = `let n = 0; window.turnstile = { render(el, o) { el.textContent = "robot check"; setTimeout(() => o.callback("e2e-person-" + ++n), 50); return "w" + n; }, remove() {} };`;
const works = (page: Page) => page.route(SCRIPT, (r) => r.fulfill({ contentType: "text/javascript", body: standIn }));

async function upToTheCheck(page: Page, number: string, name: string) {
  await page.goto(`${E2E.linkUrl}/b/demo/${CODE}`);
  await page.getByRole("textbox", { name: "Mobile number" }).fill(number);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel(/Name$/).fill(name);
  await page.locator("section", { hasText: "Date" }).getByRole("button").last().click();
  await page.locator("[data-testid=link-shift]:not([disabled])").first().click();
}

test("a visitor books a shift from a phone, without choosing a time", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await works(page);
  const number = `98250${String(Date.now()).slice(-5)}`;
  await upToTheCheck(page, number, "Leena");
  await expect(page.getByText("Arrival time")).toHaveCount(0);
  await page.screenshot({ path: "test-results/screens/public-booking-360.png", fullPage: true });
  await page.getByTestId("link-confirm").click();
  const reference = await page.getByTestId("link-reference").innerText();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.screenshot({ path: "test-results/screens/public-booking-done-360.png", fullPage: true });
  const [b] = await db<{ n: number; hours: string }>(
    `select count(*) over ()::int n, trim(to_char(s.starts_at at time zone 'Asia/Kolkata', 'FMHH12:MI AM')) hours from public.bookings b join public.shifts s on s.id = b.shift_id
     join public.persons p on p.id = b.person_id join public.contacts c on c.id = p.contact_id where c.phone_e164 = $1 and b.reference = $2`, [`+91${number}`, reference]);
  expect(b!.n).toBe(1);
  await expect(page.getByText(b!.hours)).toBeVisible();
  const message = decodeURIComponent((await page.getByRole("link", { name: "Send to my WhatsApp" }).getAttribute("href"))!);
  expect(message).toContain(`${b!.hours} - `);
});

test("a wide logo has its whole width on the booking page, at the left", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const [was] = await db<{ id: string; logo_path: string | null }>(`select l.id, l.logo_path from public.booking_links b join public.locations l on l.id = b.location_id where b.code = $1`, [CODE]);
  await db(`update public.locations set logo_path = entity_id || '/' || id || '.png' where id = $1`, [was!.id]);
  try {
    // 380 by 100: as wide as the place for it, 50 high.
    await page.route("**/brand/**", (r) => r.fulfill({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="380" height="100"><rect width="380" height="100"/></svg>` }));
    await page.goto(`${E2E.linkUrl}/b/demo/${CODE}`);
    const logo = page.locator("main img").first();
    await expect(logo).toBeVisible();
    const box = (await logo.boundingBox())!;
    expect([Math.round(box.width), Math.round(box.height)]).toEqual([192, 56]);
    expect(await logo.evaluate((el) => getComputedStyle(el).objectPosition)).toMatch(/^(0%|left)/);
  } finally {
    await db(`update public.locations set logo_path = $2 where id = $1`, [was!.id, was!.logo_path]);
  }
});

test("when the robot check does not load, the visitor reads why, keeps what was typed and tries again", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.route(SCRIPT, (r) => r.abort());
  await upToTheCheck(page, `98251${String(Date.now()).slice(-5)}`, "Arjun");
  const failed = page.getByTestId("robot-check-failed");
  await expect(failed).toContainText("did not load");
  await expect(page.getByTestId("link-confirm")).toBeDisabled();
  await page.screenshot({ path: "test-results/screens/public-booking-check-failed-360.png", fullPage: true });
  await page.unroute(SCRIPT);
  await works(page);
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(failed).toHaveCount(0);
  await page.getByTestId("link-confirm").click();
  await expect(page.getByTestId("link-reference")).toBeVisible();
});

test("the names of a shift's limits never reach the visitor's browser", async ({ page }) => {
  await works(page);
  const seen: string[] = [];
  page.on("response", async (r) => { if (r.request().method() === "POST") seen.push(await r.text().catch(() => "")); });
  await upToTheCheck(page, `98252${String(Date.now()).slice(-5)}`, "Maya");
  await expect.poll(() => seen.join("")).toContain("placesLeft");
  expect(seen.join("")).not.toMatch(/median|show_up|bracket_start|walkin/);
});
