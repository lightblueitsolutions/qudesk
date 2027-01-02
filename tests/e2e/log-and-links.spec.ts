import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { E2E } from "./env";
import { asDemo, query, signIn, trustThisBrowser } from "./helpers";

/** A correction from the live log, the audit trail as a file, and the bookings each public link brought (D-0475 to D-0477). */
const owner = "demo-owner@example.invalid";

test("a manager takes an action back from the live log, with a reason; someone who only looks is not offered it", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  // A visitor of this test: whether the demo centre has one inside depends on the hour, and other tests call them.
  const name = `Corrected ${Date.now() % 100000}`;
  const [desk] = await query<{ shift: string; reception: string }>(`
    select s.id shift, r.id reception from public.shifts s join public.entities e on e.id = s.entity_id and e.slug = 'demo' join public.counters c on c.id = s.counter_id and c.type = 'service'
    join public.counters r on r.location_id = s.location_id and r.name = 'Reception' where s.status = 'active' and now() between s.starts_at and s.ends_at order by c.number desc limit 1`);
  await asDemo("demo-reception", `select public.walk_in(gen_random_uuid(), $1) r`, [{ shift_id: desk!.shift, name, no_mobile: true, source_counter_id: desk!.reception, override_reason: "Test" }]);
  const [v] = await query<{ id: string; headcount: number; token: string }>(`
    select v.id, v.headcount, private.token_text(v.entity_id, v.token_series, v.token_number) token from public.visits v join public.persons p on p.id = v.person_id where p.name = $1`, [name]);
  const now = async () => (await query<{ headcount: number }>(`select headcount from public.visits where id = $1`, [v!.id]))[0]!.headcount;
  await asDemo("demo-manager", `select public.set_headcount(gen_random_uuid(), $1, $2) r`, [v!.id, v!.headcount + 6]);
  expect(await now()).toBe(v!.headcount + 6);
  await signIn(page, "demo-manager", "demo-manager@example.invalid");
  await page.goto("/live");
  const line = page.getByRole("button", { name: new RegExp(`^Correct: Number of people changed · ${v!.token} `) }).first();
  await line.click();
  await page.getByRole("dialog").getByLabel("Reason").fill("Typed one too many");
  await page.screenshot({ path: "test-results/screens/correct.png" });
  // The line drops: it is said, the reason stays, and a second press does it.
  await page.route("**/live", (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  await page.getByRole("button", { name: "Take it back" }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("The connection was lost");
  await expect(page.getByRole("dialog").getByLabel("Reason")).toHaveValue("Typed one too many");
  await page.unroute("**/live");
  await page.getByRole("button", { name: "Take it back" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await now()).toBe(v!.headcount);
  await expect(page.getByRole("cell", { name: "Corrected" }).first()).toBeVisible();

  await page.context().clearCookies();
  await signIn(page, "demo-analyst", "demo-analyst@example.invalid");
  await page.goto("/live");
  await expect(page.getByText("Event log")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Correct: / })).toHaveCount(0);
});

test("the audit trail downloads with the filters of the page, and a link shows how many it brought", async ({ page }) => {
  await page.context().addCookies([{ name: "qd_device", value: await trustThisBrowser(owner), url: E2E.appUrl }]);
  await signIn(page, "demo", owner);
  await asDemo("demo", `select public.save_tag(gen_random_uuid(), null, $1::jsonb) r`, [JSON.stringify({ name: `File ${Date.now() % 100000}`, colour: "grey" })]);
  await page.goto("/settings/audit?resource_type=tag");
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download as a file" }).click()]);
  expect(file.suggestedFilename()).toMatch(/^audit-trail-\d{4}-\d\d-\d\d\.csv$/);
  const lines = (await readFile(await file.path(), "utf8")).trim().split("\r\n");
  expect(lines[0]).toContain("Date and time (UTC),Who,");
  expect(lines.length).toBeGreaterThan(1);
  for (const l of lines.slice(1)) expect(l).toContain(",tag,");

  await page.goto("/settings/booking-links");
  const cells = page.locator("tbody tr td:nth-child(5)");
  for (const text of await cells.allTextContents()) expect(text).toMatch(/^\d+$/);
});
