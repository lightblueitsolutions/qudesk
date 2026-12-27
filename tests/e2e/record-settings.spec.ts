import { expect, test } from "@playwright/test";
import { E2E } from "./env";
import { query as db, signIn, trustThisBrowser } from "./helpers";

/** The settings of one counter, pipeline, provider, TV and user stand on the form of that record and do what they say (05 #17, #42, #43, #46, #47, #58). */
const KEYS = ["provider.show_other_waiting", "pipeline.entry_sees_trail", "pipeline.entry_sees_last_visits", "display.pipelines_share_tv", "pipeline.ready_on_tv_minutes", "calls.provider_out_of_order"];
const clean = () => db(`delete from public.settings s using public.entities e where e.id = s.entity_id and e.slug = 'demo' and s.key = any ($1)`, [KEYS]);
const stored = async (key: string) => (await db<{ value: unknown }>(`select s.value from public.settings s join public.entities e on e.id = s.entity_id where e.slug = 'demo' and s.key = $1`, [key])).map((x) => x.value);
const owner = "demo-owner@example.invalid";

test.beforeEach(clean);
test.afterEach(clean);

test("each one is changed on its own form, and an unchanged form writes nothing", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.context().addCookies([{ name: "qd_device", value: await trustThisBrowser(owner), url: E2E.appUrl }]);
  await signIn(page, "demo", owner);
  const save = async () => {
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };

  await page.goto("/settings/counters");
  await page.getByRole("row", { name: /Issue desk/ }).getByRole("button", { name: "Edit" }).click();
  await save();
  expect(await stored("pipeline.entry_sees_trail")).toEqual([]);
  await page.getByRole("row", { name: /Issue desk/ }).getByRole("button", { name: "Edit" }).click();
  await page.getByLabel(/^Show where the .* has been today$/).uncheck();
  await page.getByLabel(/^Show their last /).uncheck();
  await save();
  expect(await stored("pipeline.entry_sees_trail")).toEqual([false]);
  expect(await stored("pipeline.entry_sees_last_visits")).toEqual([false]);

  await page.goto("/settings/pipelines");
  await page.getByRole("button", { name: "Edit" }).first().click();
  await expect(page.getByLabel(/^Minutes that /)).toHaveValue("3");
  await page.getByLabel(/^Minutes that /).fill("7");
  await save();
  expect(await stored("pipeline.ready_on_tv_minutes")).toEqual([7]);

  await page.goto("/settings/providers");
  await page.getByRole("row", { name: /Leena/ }).getByRole("button", { name: "Edit" }).click();
  await page.getByLabel(/^Show how many wait for the other /).check();
  await save();
  expect(await stored("provider.show_other_waiting")).toEqual([true]);

  await page.goto("/settings/displays");
  await page.getByRole("button", { name: "Edit" }).first().click();
  await page.getByLabel(/^Show every .* not only the first$/).uncheck();
  await save();
  expect(await stored("display.pipelines_share_tv")).toEqual([false]);

  await page.goto("/settings/users?q=demo-leena");
  await page.getByRole("button", { name: "Edit" }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Modules" }).click();
  await page.getByLabel(/^May call any waiting /).check();
  await page.screenshot({ path: "test-results/screens/user-own-setting.png" });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => stored("calls.provider_out_of_order")).toEqual([true]);
  // Someone whose role already gives it is not asked.
  await page.goto("/settings/users?q=demo-manager");
  await page.getByRole("button", { name: "Edit" }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Modules" }).click();
  await expect(page.getByRole("dialog").getByText("Always from the role")).toBeVisible();
  await expect(page.getByLabel(/^May call any waiting /)).toHaveCount(0);
});

test("the entry counter shows the last visits of the one it looks up", async ({ page }) => {
  // Someone who is here today, given a visit of nine days ago.
  const [v] = await db<{ token: string; day: string; provider: string; counter: string; old: string }>(`
    with now as (
      select v.*, c.id counter, p.id seen, p.name provider from public.visits v join public.entities e on e.id = v.entity_id and e.slug = 'demo'
      join public.counters c on c.location_id = v.location_id and c.type = 'pipeline' and c.deleted_at is null and exists (select 1 from public.pipeline_entry_counters pe where pe.counter_id = c.id)
      join public.providers p on p.entity_id = v.entity_id and p.name = 'Leena'
      where v.business_date = private.business_date(v.location_id) and v.status = 'open' and v.token_series = 'main' and v.person_id is not null order by v.token_number limit 1),
    before as (
      insert into public.visits (entity_id, location_id, business_date, person_id, kind, token_series, token_number, status, first_provider_id, checked_in_at)
      select entity_id, location_id, business_date - 9, person_id, kind, 'main', 9871, 'closed', seen, checked_in_at - interval '9 days' from now returning id, business_date)
    select private.token_text(now.entity_id, now.token_series, now.token_number) token, to_char(before.business_date, 'DD') as day, now.provider, now.counter, before.id old from now, before`);
  expect(v, "someone is waiting in the demo place").toBeTruthy();
  try {
    await signIn(page, "demo-issue");
    await page.goto(`/w/${v!.counter}`);
    await page.getByTestId("token-search").fill(v!.token);
    await expect(page.getByTestId("last-visits")).toContainText(v!.day);
    await expect(page.getByTestId("last-visits")).toContainText(`· ${v!.provider}`);
    await page.screenshot({ path: "test-results/screens/last-visits.png" });
  } finally {
    await db(`delete from public.visits where id = $1`, [v!.old]);
  }
});
