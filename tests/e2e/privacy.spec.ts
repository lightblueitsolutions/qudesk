import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

/**
 * Privacy (07 §5, D-0340, D-0341, D-0343): the consent tick starts empty and is not needed; a
 * visitor without a mobile is found by token and day; reading the file does not close the request,
 * a button does; removal takes the name away.
 */
const sql = async <T>(q: string, args: unknown[]): Promise<T[]> => {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try { return (await c.query(q, args)).rows as T[]; } finally { await c.end(); }
};

test("the consent tick starts empty, belongs to one number, and only a tick records consent", async ({ page }) => {
  const run = String(Date.now()).slice(-6);
  await signIn(page, "demo-reception");
  const issue = async (mobile: string, name: string, tick: boolean) => {
    await page.getByRole("button", { name: "Walk-in", exact: true }).click();
    await page.getByTestId("walkin-mobile").fill(mobile);
    await page.getByTestId("walkin-name").fill(name);
    await page.getByTestId("walkin-provider").filter({ hasText: "Leena" }).click();
    const over = page.getByText(/over its limit/);
    if (await over.isVisible().catch(() => false)) await page.getByRole("button", { name: "Urgent" }).click();
    const box = page.getByTestId("consent-tick");
    await expect(box).not.toBeChecked();
    if (tick) {
      await box.check();
      // Another number is another person: the tick is empty again.
      await page.getByTestId("walkin-mobile").fill(`${mobile.slice(0, -1)}${(Number(mobile.slice(-1)) + 1) % 10}`);
      await page.getByTestId("walkin-name").fill(name);
      await expect(box).not.toBeChecked();
      await page.getByTestId("walkin-mobile").fill(mobile);
      await page.getByTestId("walkin-name").fill(name);
      await box.check();
      await page.getByRole("dialog").screenshot({ path: "test-results/screens/consent-tick.png" });
    }
    await page.getByTestId("issue-token").click();
    const number = page.getByTestId("token-number");
    const overrun = page.getByTestId("overrun-check");
    await expect(number.or(overrun)).toBeVisible();
    if (await overrun.isVisible()) await page.getByRole("button", { name: /^Keep with/ }).click();
    await expect(number).toBeVisible();
    await page.keyboard.press("Escape");
    await page.goto(page.url());
  };
  await issue(`9001${run}`, `Ticked ${run}`, true);
  await issue(`9002${run}`, `Unticked ${run}`, false);
  const rows = await sql<{ phone_e164: string; n: number; who: string | null }>(
    `select c.phone_e164, count(s.id)::int n, max(u.username) who from public.contacts c left join public.consents s on s.contact_id = c.id and s.confirmed_at is not null
       left join public.users u on u.id = s.recorded_by where c.phone_e164 = any ($1) group by 1 order by 1`, [[`+919001${run}`, `+919002${run}`]]);
  expect(rows).toEqual([{ phone_e164: `+919001${run}`, n: 1, who: "demo-reception" }, { phone_e164: `+919002${run}`, n: 0, who: null }]);
});

test("a visitor without a mobile: file, given by a button, corrected, removed", async ({ page }) => {
  test.setTimeout(120_000);
  const run = String(Date.now()).slice(-6);
  const name = `Nomobile ${run}`;
  // A visit of today that is over, by a visitor without a mobile.
  const [v] = await sql<{ n: number; d: string; location: string }>(
    `with loc as (select l.id, l.entity_id, l.name, private.business_date(l.id) d from public.locations l join public.entities e on e.id = l.entity_id where e.slug = 'demo' order by l.created_at limit 1),
       p as (insert into public.persons (entity_id, name, is_anonymous) select entity_id, $1, true from loc returning id)
     insert into public.visits (entity_id, location_id, business_date, kind, token_series, token_number, person_id, status, outcome, no_mobile, checked_in_at, checked_out_at, checkout_kind)
     select loc.entity_id, loc.id, loc.d, 'walk_in', 'main', 8000 + (random() * 1900)::int, p.id, 'closed', 'complete', true, now(), now(), 'manual' from loc, p
     returning token_number n, business_date::text d, (select name from loc) location`, [name]);
  const email = "demo-owner@example.invalid";
  const device = await trustThisBrowser(email);
  await page.context().addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
  await signIn(page, "demo", email);
  await page.goto("/settings/audit?tab=privacy");
  const log = async (kind: string) => {
    await page.getByLabel("Search by").selectOption("token");
    await page.locator("input[name=token]").fill(String(v!.n));
    await page.locator("input[name=date]").fill(v!.d);
    await page.locator("select[name=location_id]").selectOption({ label: v!.location });
    await page.locator("select[name=kind]").selectOption(kind);
    await page.getByRole("button", { name: "Log request" }).click();
    await expect(page.getByText("Request logged.")).toBeVisible();
    return page.getByRole("row").filter({ hasText: String(v!.n) }).first();
  };
  // A mistyped token is corrected without losing the rest of the form: a removal stays a removal.
  await page.getByLabel("Search by").selectOption("token");
  await page.locator("select[name=kind]").selectOption("removal");
  await page.locator("input[name=token]").fill("Q");
  await page.locator("input[name=date]").fill(v!.d);
  await page.getByRole("button", { name: "Log request" }).click();
  await expect(page.locator("form").getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Search by")).toHaveValue("token");
  await expect(page.locator("select[name=kind]")).toHaveValue("removal");
  await expect(page.locator("input[name=token]")).toHaveValue("Q");
  await expect(page.locator("input[name=date]")).toHaveValue(v!.d);

  let row = await log("access");
  const [file] = await Promise.all([page.waitForEvent("download"), row.getByRole("button", { name: "Download" }).click()]);
  expect(await (await import("node:fs/promises")).readFile(await file.path(), "utf8")).toContain(name);
  await page.reload();
  row = page.getByRole("row").filter({ hasText: String(v!.n) }).first();
  await expect(row.getByText("Open")).toBeVisible();
  await page.screenshot({ path: "test-results/screens/privacy-requests.png" });
  await row.getByRole("button", { name: "Mark as given" }).click();
  await expect(row.getByText("File given")).toBeVisible();
  // A link opened by itself makes no file: it leads to this page.
  const [ask] = await sql<{ id: string }>(`select id from public.data_requests where given_token = $1 order by created_at desc limit 1`, [String(v!.n)]);
  const opened = await page.request.get(`/api/privacy/access/${ask!.id}`, { maxRedirects: 0 });
  expect([opened.status(), opened.headers().location]).toEqual([303, expect.stringContaining("/settings/audit?tab=privacy")]);

  row = await log("correction");
  await row.getByLabel("Right name").fill(`${name} Right`);
  await row.getByRole("button", { name: "Save and mark corrected" }).click();
  await expect(row.getByText("Corrected")).toBeVisible();

  row = await log("removal");
  await row.getByRole("button", { name: "Remove identity" }).click();
  await page.getByLabel("Type REMOVE to confirm").fill("REMOVE");
  await page.getByRole("button", { name: "Remove for good" }).click();
  await expect(row.getByText("Removed")).toBeVisible();
  expect(await sql(`select 1 from public.persons where name like $1`, [`${name}%`])).toEqual([]);
});
