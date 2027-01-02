import { expect, test, type Page, type Request } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

/**
 * What must be read before the big button stands beside it, at every size (D-0388), and a provider
 * who would finish late: one tap books the next shift (03 §5.3).
 */
async function db<T extends object>(sql: string, args: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try { return (await c.query<T>(sql, args)).rows; } finally { await c.end(); }
}
const owner = "demo-owner@example.invalid";
/** In sight without scrolling, wherever the form above stands. */
async function beside(page: Page, confirm: string) {
  for (const top of [0, 100_000]) {
    await page.locator("dialog[open] .overflow-y-auto").first().evaluate((el, y) => { el.scrollTop = y; }, top);
    for (const id of ["read-back", "consent-tick", confirm]) await expect(page.getByTestId(id)).toBeInViewport({ ratio: 1 });
  }
}

for (const size of [{ width: 1366, height: 768 }, { width: 768, height: 1024 }, { width: 360, height: 740 }]) {
  test(`the read-back and the consent stand beside the button at ${size.width}`, async ({ page }) => {
    await page.setViewportSize(size);
    const tag = String(Date.now()).slice(-6);
    await page.context().addCookies([{ name: "qd_device", value: await trustThisBrowser(owner), url: E2E.appUrl }]);
    await signIn(page, "demo", owner);
    await page.goto("/bookings");
    await page.getByRole("button", { name: "Book token" }).first().click();
    await page.getByTestId("mode-walk-in").click();
    await page.getByTestId("mode-book").click();
    await expect(page.getByTestId("read-back")).toBeHidden();
    await page.getByTestId("book-mobile").fill(`98${tag}21`);
    await page.getByTestId("book-name").fill(`Beside ${tag}`);
    await page.locator("dialog[open]").getByRole("button", { name: /^\w{3}, \d/ }).last().click();
    await page.getByTestId("book-provider").first().click();
    await expect(page.getByTestId("read-back")).toContainText(`Beside ${tag}`);
    await beside(page, "confirm-booking");
    await page.screenshot({ path: `test-results/screens/beside-confirm-${size.width}.png` });
    if (size.width !== 1366) return;
    // A page magnified to 200%, or a phone on its side: everything scrolls together, so the form keeps its room.
    await page.setViewportSize({ width: 683, height: 384 });
    await page.getByTestId("book-mobile").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("book-mobile")).toBeInViewport({ ratio: 1 });
    await page.getByTestId("confirm-booking").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("confirm-booking")).toBeInViewport({ ratio: 1 });
  });
}

test("the shifts of a day that was left again never stand under the day that is chosen", async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await page.context().addCookies([{ name: "qd_device", value: await trustThisBrowser(owner), url: E2E.appUrl }]);
  await signIn(page, "demo", owner);
  await page.goto("/bookings");
  // A slow line: today's shifts are still on their way when another day is chosen.
  let held = false;
  let chosen = () => {};
  const other = new Promise<void>((r) => { chosen = r; });
  await page.route("**/*", async (route) => {
    if (!route.request().headers()["next-action"]) return route.continue();
    const response = await route.fetch();
    if ((await response.text()).includes('"too_late"')) {
      if (held) await new Promise((r) => setTimeout(r, 1_000));
      held = true;
      await other;
    }
    await route.fulfill({ response });
  });
  await page.getByRole("button", { name: "Book token" }).first().click();
  await page.getByTestId("book-mobile").fill(`98${tag}31`);
  await page.getByTestId("book-name").fill(`Slow ${tag}`);
  await page.locator("dialog[open]").getByRole("button", { name: /^\w{3}, \d/ }).last().click();
  await expect.poll(() => held, { message: "today's shifts were held back" }).toBe(true);
  chosen();
  await page.getByTestId("book-provider").first().click();
  await expect(page.getByTestId("read-back")).toContainText(`Slow ${tag}`);
  const read = await page.getByTestId("read-back").innerText();
  await page.waitForTimeout(3_500);
  await expect(page.getByTestId("read-back")).toBeVisible();
  expect(await page.getByTestId("read-back").innerText()).toBe(read);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

/** The one request that carries this field. Others may be under way at the same moment and are left alone. */
const sends = (r: Request, field: string) => !!r.headers()["next-action"] && !!r.postData()?.includes(`"${field}"`);

test("a line lost while booking: nothing can be changed, and the same press again books once", async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await page.context().addCookies([{ name: "qd_device", value: await trustThisBrowser(owner), url: E2E.appUrl }]);
  await signIn(page, "demo", owner);
  await page.goto("/bookings");
  await page.getByRole("button", { name: "Book token" }).first().click();
  await page.getByTestId("book-mobile").fill(`98${tag}41`);
  await page.getByTestId("book-name").fill(`Lost ${tag}`);
  const form = page.locator("dialog[open]");
  // A list that does not load says so and can be asked for again.
  await expect(page.getByTestId("book-provider").first()).toBeVisible();
  await page.route("**/*", (route) => (route.request().headers()["next-action"] ? route.abort() : route.continue()));
  await form.getByRole("button", { name: /^\w{3}, \d/ }).last().click();
  await expect(form.getByText("The connection was lost.")).toBeVisible();
  await page.unrouteAll();
  await form.getByRole("button", { name: "Try again" }).click();
  await page.getByTestId("book-provider").first().click();
  await expect(page.getByTestId("block-fill")).toBeVisible();
  // The booking arrives, its answer does not.
  await page.route("**/*", async (route) => {
    if (!sends(route.request(), "consentAgreed")) return route.continue();
    await route.fetch();
    await route.abort();
  });
  await page.getByTestId("confirm-booking").click();
  await expect(form.getByText("The connection was lost. Press again: nothing is done twice.")).toBeVisible();
  for (const id of ["book-mobile", "book-name", "consent-tick"]) await expect(page.getByTestId(id)).toBeDisabled();
  await expect(page.getByTestId("book-provider").first()).toBeDisabled();
  await page.unrouteAll();
  await page.getByTestId("confirm-booking").click();
  const reference = await page.getByTestId("booking-reference").innerText();
  const made = await db<{ reference: string }>(`select b.reference from public.bookings b join public.persons p on p.id = b.person_id join public.contacts c on c.id = p.contact_id where c.phone_e164 = $1`, [`+9198${tag}41`]);
  expect(made).toEqual([{ reference }]);
});

test("a walk-in on a lost line: the last place is taken, and the same press again shows its one token", async ({ page }) => {
  await signIn(page, "demo-reception");
  const [l] = await db<{ id: string }>(`select l.id from public.locations l join public.entities e on e.id = l.entity_id where e.slug = 'demo' order by l.created_at limit 1`);
  const open = await db<{ id: string; ends_at: Date; overrun_minutes: number; walkin_cap: number | null; walkin_block: string; name: string; taken: number }>(
    `select s.id, s.ends_at, s.overrun_minutes, s.walkin_cap, s.walkin_block, p.name,
       (select count(*)::int from public.visits v join public.queue_entries q on q.visit_id = v.id where q.shift_id = s.id and v.kind = 'walk_in' and v.status <> 'undone') taken
     from public.shifts s join public.providers p on p.id = s.provider_id where s.location_id = $1 and private.shift_open_now(s) order by s.starts_at, p.name`, [l!.id]);
  const mine = open[0]!;
  const tag = String(Date.now()).slice(-6);
  const made = () => db<{ token: number }>(`select v.token_number token from public.visits v join public.persons p on p.id = v.person_id join public.contacts c on c.id = p.contact_id where c.phone_e164 = $1`, [`+9198${tag}51`]);
  try {
    // One place is left, and there is time enough for everybody who waits.
    await db(`update public.shifts s set ends_at = greatest(s.ends_at, least(now() + interval '12 hours', (select min(n.starts_at) from public.shifts n
        where n.status = 'active' and n.id <> s.id and n.starts_at >= s.ends_at and (n.provider_id = s.provider_id or n.counter_id = s.counter_id)))),
        overrun_minutes = 240, walkin_cap = $2, walkin_block = 'hard' where s.id = $1`, [mine.id, mine.taken + 1]);
    await page.reload();
    await page.getByRole("button", { name: "Walk-in", exact: true }).click();
    await page.getByTestId("walkin-mobile").fill(`98${tag}51`);
    await page.getByTestId("walkin-name").fill(`Lost ${tag}`);
    const provider = page.getByTestId("walkin-provider").filter({ hasText: mine.name });
    await expect(provider).toContainText("1 of");
    await provider.click();
    // The walk-in arrives, its answer does not.
    await page.route("**/*", async (route) => {
      if (!sends(route.request(), "headcount")) return route.continue();
      await route.fetch();
      await route.abort();
    });
    await page.getByTestId("issue-token").click();
    await expect(page.getByText("The connection was lost. Press again: nothing is done twice.")).toBeVisible();
    await page.unrouteAll();
    await expect(page.getByTestId("walkin-name")).toBeDisabled();
    await expect(provider, "the desk has counted it").toContainText("Limit reached", { timeout: 20_000 });
    await page.getByTestId("issue-token").click();
    const token = Number(await page.getByTestId("token-number").innerText());
    expect(await made()).toEqual([{ token }]);
  } finally {
    await db(`update public.shifts set ends_at = $2, overrun_minutes = $3, walkin_cap = $4, walkin_block = $5 where id = $1`, [mine.id, mine.ends_at, mine.overrun_minutes, mine.walkin_cap, mine.walkin_block]);
  }
});

test("the provider would finish late: one tap books the walk-in into the next shift, and moves somebody who had a booking", async ({ page }) => {
  await signIn(page, "demo-reception");
  const [l] = await db<{ id: string }>(`select l.id from public.locations l join public.entities e on e.id = l.entity_id where e.slug = 'demo' order by l.created_at limit 1`);
  const open = await db<{ id: string; ends_at: Date; overrun_minutes: number; walkin_cap: number | null; name: string; next: string | null }>(
    `select s.id, s.ends_at, s.overrun_minutes, s.walkin_cap, p.name, (select n.id from public.shifts n where n.provider_id = s.provider_id and n.location_id = s.location_id and n.status = 'active'
       and n.starts_at >= s.ends_at order by n.starts_at limit 1) as next
     from public.shifts s join public.providers p on p.id = s.provider_id where s.location_id = $1 and private.shift_open_now(s) order by s.starts_at, p.name`, [l!.id]);
  const mine = open.find((s) => s.next)!;
  const tag = String(Date.now()).slice(-6);
  try {
    // Every shift of this moment ends in two minutes: nobody can finish in time.
    await db(`update public.shifts set ends_at = now() + interval '2 minutes', overrun_minutes = 0, walkin_cap = null where id = any($1)`, [open.map((s) => s.id)]);
    await page.reload();
    await page.getByRole("button", { name: "Walk-in", exact: true }).click();
    await page.getByTestId("walkin-mobile").fill(`98${tag}31`);
    await page.getByTestId("walkin-name").fill(`Late ${tag}`);
    await page.getByTestId("walkin-provider").filter({ hasText: mine.name }).click();
    await beside(page, "issue-token");
    await page.getByTestId("issue-token").click();
    await expect(page.getByTestId("overrun-check")).toContainText(`of ${mine.name} is`);
    await page.screenshot({ path: "test-results/screens/overrun-next.png" });
    await page.getByTestId("overrun-next").click();
    await expect(page.getByTestId("booking-reference")).toBeVisible();
    await page.screenshot({ path: "test-results/screens/overrun-booked.png" });
    const reference = await page.getByTestId("booking-reference").innerText();
    const [b] = await db<{ later: boolean; answer: string; visits: number }>(
      `select b.shift_id <> $2 later, (select data ->> 'answer' from public.events where booking_id = b.id and kind = 'prompt.answered') answer,
         (select count(*)::int from public.visits where person_id = b.person_id) visits
       from public.bookings b where b.reference = $1 and b.location_id = $3 order by b.created_at desc limit 1`, [reference, mine.id, l!.id]);
    expect(b).toEqual({ later: true, answer: "next_shift", visits: 0 });

    // Somebody who booked the late shift itself: the same one tap moves the booking.
    const [old] = await db<{ id: string }>(
      `with who as (insert into public.persons (entity_id, name) select entity_id, $2 from public.shifts where id = $1 returning id)
       insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year, source_kind, no_mobile)
       select s.entity_id, s.location_id, who.id, s.id, s.provider_id, s.business_date, s.starts_at, $3, 2026, 'counter', true from public.shifts s, who where s.id = $1 returning id`,
      [mine.id, `Moved ${tag}`, `T-${tag}`]);
    await page.reload();
    await page.getByRole("button", { name: "Check in", exact: true }).first().click();
    await page.getByTestId("check-in-mode-name").click();
    await page.getByTestId("check-in-search").fill(`Moved ${tag}`);
    await page.getByTestId("check-in-confirm").click();
    await page.getByTestId("overrun-next").click();
    await expect(page.getByTestId("booking-reference")).toBeVisible();
    await expect(page.locator("dialog[open]").last()).toContainText(`Moved ${tag}`);
    expect(await db(`select b.outcome, (select data ->> 'answer' from public.events where booking_id = b.moved_to_booking_id and kind = 'prompt.answered') answer from public.bookings b where b.id = $1`, [old!.id]))
      .toEqual([{ outcome: "moved", answer: "next_shift" }]);
  } finally {
    for (const s of open) await db(`update public.shifts set ends_at = $2, overrun_minutes = $3, walkin_cap = $4 where id = $1`, [s.id, s.ends_at, s.overrun_minutes, s.walkin_cap]);
  }
});
