import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { signIn } from "./helpers";

/**
 * The front desk without internet (06 §5, D-0344 to D-0347): opening, closing and the next
 * morning without a connection; a check-in made while others are being sent; one that the
 * branch refuses; a booking; and sign-out with check-ins still waiting.
 */
const sql = async <T>(q: string, args: unknown[] = []): Promise<T[]> => {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try { return (await c.query(q, args)).rows as T[]; } finally { await c.end(); }
};
const run = () => String(Date.now()).slice(-6);
interface Kept { cid: string; token_number: number; business_date: string; occurred_at: string; shift_id: string; booking_id: string | null; state: string }

/** Reads and writes the desk's own store, as the browser holds it. */
const kept = (page: Page) => page.evaluate(() => new Promise<Kept[]>((resolve, reject) => {
  const open = indexedDB.open("qudesk-desk-2");
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const all = open.result.transaction("check_ins").objectStore("check_ins").getAll();
    all.onsuccess = () => { open.result.close(); resolve((all.result as Kept[]).sort((a, b) => a.occurred_at.localeCompare(b.occurred_at))); };
  };
}));
const setKept = (page: Page, changes: Record<string, Partial<Kept>>) => page.evaluate((c) => new Promise<void>((resolve, reject) => {
  const open = indexedDB.open("qudesk-desk-2");
  open.onsuccess = () => {
    const tx = open.result.transaction("check_ins", "readwrite");
    const s = tx.objectStore("check_ins");
    for (const [cid, change] of Object.entries(c)) {
      const get = s.get(cid);
      get.onsuccess = () => s.put({ ...(get.result as object), ...change });
    }
    tx.oncomplete = () => { open.result.close(); resolve(); };
    tx.onerror = () => reject(tx.error);
  };
}), changes);
const days = (page: Page) => page.evaluate(() => new Promise<{ business_date: string; numbers: number[]; shifts: { shift_id: string; starts_at: string }[] }[]>((resolve) => {
  const open = indexedDB.open("qudesk-desk-2");
  open.onsuccess = () => {
    const kv = open.result.transaction("kv").objectStore("kv");
    const last = kv.get("last_desk");
    last.onsuccess = () => {
      const desk = kv.get(`desk:${last.result as string}`);
      desk.onsuccess = () => { open.result.close(); resolve((desk.result as { days: [] } | undefined)?.days ?? []); };
    };
  };
}));

/** Signs in at the front desk and waits until everything for a time without internet is kept. */
async function openDesk(page: Page) {
  await signIn(page, "demo-reception");
  await expect(page.getByTestId("front-desk")).toBeVisible();
  await expect.poll(async () => (await days(page).catch(() => []))[0]?.numbers.length ?? 0, { timeout: 20_000 }).toBeGreaterThanOrEqual(20);
  await expect.poll(() => page.evaluate(async () => Boolean(await (await caches.open("qudesk-desk-v2")).match("/offline-desk"))), { timeout: 20_000 }).toBe(true);
}
async function drop(page: Page, context: BrowserContext) {
  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(page.getByTestId("offline-banner")).toBeVisible();
}
async function back(page: Page, context: BrowserContext) {
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
}
async function checkIn(page: Page, name: string, mobile = `9000${run()}`) {
  await page.getByRole("button", { name: "Offline check-in" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await dialog.getByLabel("Number").fill(mobile);
  await expect(dialog.getByTestId("consent-tick")).not.toBeChecked();
  await page.getByRole("button", { name: "Issue and print" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("offline check-in issues reserved numbers and replays them", async ({ page, context }) => {
  await openDesk(page);
  await drop(page, context);
  const banner = page.getByTestId("offline-banner");
  const issued: { name: string; at: number }[] = [];
  const id = run();
  for (const name of [`Offline One ${id}`, `Offline Two ${id}`]) {
    issued.push({ name, at: Date.now() });
    await checkIn(page, name);
  }
  await expect(banner).toContainText("2 waiting to send");
  const local = await kept(page);
  expect(local).toHaveLength(2);
  expect(new Set(local.map((x) => x.token_number)).size).toBe(2);

  await page.waitForTimeout(2000);
  await back(page, context);
  await expect(page.getByTestId("offline-report")).toContainText("2 offline check-ins were sent", { timeout: 20_000 });
  expect(await kept(page)).toHaveLength(0);

  const rows = await sql<{ name: string; checked_in_at: string; entered_at: string; state: string; token_number: number; consents: number }>(
    `select p.name, v.checked_in_at, v.token_number, q.state, q.entered_at, (select count(*)::int from public.consents c where c.contact_id = p.contact_id) consents
       from public.visits v join public.persons p on p.id = v.person_id join public.queue_entries q on q.visit_id = v.id
      where p.name = any ($1) order by v.checked_in_at`, [issued.map((x) => x.name)]);
  expect(rows.map((x) => x.name)).toEqual(issued.map((x) => x.name));
  for (const [i, row] of rows.entries()) {
    expect(row.state).toBe("waiting");
    expect(row.token_number).toBe(local[i]!.token_number);
    expect(row.consents).toBe(0);
    // Arrival is the time it was issued offline, not the time it was sent.
    expect(Math.abs(new Date(row.checked_in_at).getTime() - issued[i]!.at)).toBeLessThan(8000);
    expect(new Date(row.entered_at).getTime()).toBe(new Date(row.checked_in_at).getTime());
  }
});

test("a whole day without internet: opening, closing, the next morning, and every check-in in its own day", async ({ page, context }) => {
  test.setTimeout(120_000);
  await openDesk(page);
  const [today, next] = await days(page);
  expect(next).toBeTruthy();
  const id = run();

  // The desk is opened with no connection at all: from the real address to the kept page.
  await context.setOffline(true);
  const desk = page.url();
  await page.goto(desk);
  await expect(page).toHaveURL(/\/offline-desk$/);
  await expect(page.getByRole("heading", { name: "No internet" })).toBeVisible();
  await checkIn(page, `Evening ${id}`);
  await expect(page.getByTestId("offline-last")).toContainText(`Evening ${id}`);
  await page.screenshot({ path: "test-results/screens/offline-page.png" });

  // The window is closed. In the next morning's first hour it is opened again, still offline.
  await page.goto("about:blank");
  await page.clock.setFixedTime(new Date(new Date(next!.shifts[0]!.starts_at).getTime() + 10 * 60_000));
  await page.goto(desk);
  await expect(page.getByRole("heading", { name: "No internet" })).toBeVisible();
  await checkIn(page, `Morning ${id}`);
  const made = await kept(page);
  expect(made.map((x) => x.business_date)).toEqual([today!.business_date, next!.business_date]);
  expect(today!.numbers).toContain(made[0]!.token_number);
  expect(next!.numbers).toContain(made[1]!.token_number);

  // The server's clock cannot be moved, so the night is played the other way round: the first
  // day becomes yesterday, for the database and for this browser alike, and the morning today.
  await page.clock.setFixedTime(new Date());
  const [evening, morning] = made as [Kept, Kept];
  const [y] = await sql<{ d: string }>("select (($1::date) - 1)::text d", [today!.business_date]);
  await sql(`update public.shifts o set status = 'cancelled' from public.shifts s where s.id = $1 and o.id <> s.id and o.status = 'active' and o.location_id = s.location_id
    and tstzrange(o.starts_at, o.ends_at) && tstzrange(s.starts_at - interval '1 day', s.ends_at - interval '1 day')`, [evening.shift_id]);
  await sql("update public.shifts set business_date = business_date - 1, starts_at = starts_at - interval '1 day', ends_at = ends_at - interval '1 day' where id = $1", [evening.shift_id]);
  try {
    // The same number yesterday, unless an earlier run on this database has used it.
    const [free] = await sql<{ n: number }>(`select n from generate_series($1::int, 1, -1) n where not exists (select 1 from public.token_reservations r
      where r.location_id = (select location_id from public.shifts where id = $2) and r.business_date = $3 and r.token_number = n)
      and not exists (select 1 from public.visits v where v.business_date = $3 and v.token_number = n) limit 1`, [evening.token_number, evening.shift_id, y!.d]);
    await sql(`insert into public.token_reservations select (jsonb_populate_record(r, jsonb_build_object('id', gen_random_uuid(), 'business_date', $1::text, 'visit_id', null, 'token_number', $4::int))).* from public.token_reservations r
      where r.business_date = $2 and r.token_number = $3`, [y!.d, today!.business_date, evening.token_number, free!.n]);
    const morningShift = today!.shifts.find((s) => s.shift_id !== evening.shift_id)!;
    const number = today!.numbers.find((n) => n !== evening.token_number)!;
    await setKept(page, {
      [evening.cid]: { business_date: y!.d, token_number: free!.n, occurred_at: new Date(new Date(evening.occurred_at).getTime() - 24 * 3600_000).toISOString() },
      [morning.cid]: { business_date: today!.business_date, occurred_at: new Date().toISOString(), shift_id: morningShift.shift_id, token_number: number },
    });

    // The connection is back: the page opens the full desk by itself and sends.
    await context.setOffline(false);
    await page.waitForURL((u) => u.pathname.startsWith("/w/"), { timeout: 20_000 });
    await expect(page.getByTestId("offline-report")).toContainText("2 offline check-ins were sent. 1 of them went into the earlier day it was made on", { timeout: 20_000 });
    expect(await kept(page)).toHaveLength(0);
    const rows = await sql<{ name: string; d: string; token_number: number; state: string }>(
      `select p.name, v.business_date::text d, v.token_number, v.status state from public.visits v join public.persons p on p.id = v.person_id where p.name like $1 order by v.checked_in_at`, [`% ${id}`]);
    expect(rows.map((r) => [r.name, r.d, r.token_number])).toEqual([[`Evening ${id}`, y!.d, free!.n], [`Morning ${id}`, today!.business_date, number]]);
    expect(rows[0]!.state).toBe("closed");
    expect(rows[1]!.state).toBe("open");
  } finally {
    await sql("update public.shifts set business_date = business_date + 1, starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day' where id = $1", [evening.shift_id]);
  }
});

test("a check-in made while others are being sent is kept, and a refused one stays with its name", async ({ page, context }) => {
  await openDesk(page);
  await drop(page, context);
  const id = run();
  await checkIn(page, `First ${id}`);
  await checkIn(page, `Wrong ${id}`);
  const [, wrong] = await kept(page);
  // A number that no desk was given: the branch refuses it.
  await setKept(page, { [wrong!.cid]: { token_number: 9999 } });

  // Sending starts, and the first answer is slow. Meanwhile the connection drops again and somebody is checked in.
  let slow: (() => void) | null = null;
  const held = new Promise<void>((r) => { slow = r; });
  await page.route((u) => u.pathname.startsWith("/w/"), async (route) => {
    if (route.request().method() === "POST" && (route.request().postData() ?? "").includes("token_number")) await held;
    await route.continue().catch(() => undefined);
  });
  await back(page, context);
  await page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes("token_number"));
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await checkIn(page, `Between ${id}`);
  slow!();
  const refused = page.getByTestId("offline-refused");
  await expect(refused).toContainText(`Wrong ${id}`, { timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(async () => (await sql<{ name: string }>("select name from public.persons where name like $1 order by name", [`% ${id}`])).map((r) => r.name), { timeout: 20_000 })
    .toEqual([`Between ${id}`, `First ${id}`]);
  await page.screenshot({ path: "test-results/screens/offline-refused.png" });

  // It is still there after a reload, until somebody clears it.
  await page.reload();
  await expect(refused).toContainText(`Wrong ${id}`);
  await refused.getByRole("button", { name: "Clear" }).click();
  await expect(refused).toHaveCount(0);
  expect(await kept(page)).toHaveLength(0);
});

test("a booking is checked in without internet", async ({ page, context }) => {
  const id = run();
  const name = `Booked ${id}`;
  const [b] = await sql<{ id: string }>(
    `with s as (select sh.* from public.shifts sh join public.entities e on e.id = sh.entity_id join public.locations l on l.id = sh.location_id
        join public.user_counters uc on true join public.users u on u.id = uc.user_id and u.username = 'demo-reception' join public.counters c on c.id = uc.counter_id and c.location_id = l.id
        where e.slug = 'demo' and sh.status = 'active' and sh.starts_at <= now() and sh.ends_at > now() limit 1),
      p as (insert into public.persons (entity_id, name) select entity_id, $1 from s returning id, entity_id)
      insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, bracket_start, business_date, reference, ref_year, source_kind, no_mobile)
      select s.entity_id, s.location_id, p.id, s.id, s.provider_id, s.starts_at, s.business_date, $2, extract(year from s.business_date)::int, 'counter', true from s, p returning id`, [name, `OF${id}`]);
  expect(b).toBeTruthy();
  await openDesk(page);
  await drop(page, context);
  await page.getByRole("button", { name: "Offline check-in" }).click();
  await page.locator("#offline-find").fill(`of${id}`);
  await page.getByRole("button", { name: new RegExp(name) }).click();
  await expect(page.getByTestId("offline-booking")).toContainText(name);
  await page.getByRole("dialog").screenshot({ path: "test-results/screens/offline-booking.png" });
  await page.getByRole("button", { name: "Issue and print" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await back(page, context);
  await expect(page.getByTestId("offline-report")).toContainText("1 offline check-in was sent", { timeout: 20_000 });
  const rows = await sql<{ booking_id: string; name: string }>("select v.booking_id, p.name from public.visits v join public.persons p on p.id = v.person_id where v.booking_id = $1", [b!.id]);
  expect(rows).toEqual([{ booking_id: b!.id, name }]);
});

test("sign-out warns while check-ins wait, and leaves no readable name on the computer", async ({ page, context }) => {
  await openDesk(page);
  await drop(page, context);
  const name = `Waiting ${run()}`;
  await checkIn(page, name);
  // The connection is back, but this check-in cannot be sent yet.
  await page.route((u) => u.pathname.startsWith("/w/"), (route) =>
    route.request().method() === "POST" && (route.request().postData() ?? "").includes("token_number") ? route.abort() : route.continue());
  await context.setOffline(false);
  const signOut = async () => {
    await page.getByTestId("profile-menu").or(page.getByRole("button", { name: /Profile|Account|My profile/ })).first().click();
    await page.getByRole("button", { name: "Sign out" }).last().click();
  };
  await signOut();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("1 check-in made without internet is still on this computer");
  await page.screenshot({ path: "test-results/screens/sign-out-warning.png" });
  await dialog.getByRole("button", { name: "Stay signed in" }).click();
  await expect(page.getByTestId("front-desk")).toBeVisible();
  await signOut();
  await page.getByTestId("sign-out-anyway").click();
  await page.waitForURL(/\/sign-in/);
  await expect(page.getByText(/1 check-in made without internet waits on this computer/)).toBeVisible();

  // Signed out and without internet: the offline page works, with no name on it.
  await context.setOffline(true);
  await page.goto("/offline-desk");
  await expect(page.getByTestId("offline-banner")).toContainText("1 waiting to send");
  await expect(page.getByText(name)).toHaveCount(0);
  const plain = await page.evaluate(async () => {
    const out: unknown[] = [];
    for (const d of await indexedDB.databases()) {
      await new Promise<void>((resolve) => {
        const open = indexedDB.open(d.name!);
        open.onsuccess = () => {
          const names = [...open.result.objectStoreNames];
          if (!names.length) { resolve(); return; }
          const tx = open.result.transaction(names);
          for (const n of names) tx.objectStore(n).getAll().onsuccess = (e) => out.push((e.target as IDBRequest).result);
          tx.oncomplete = () => { open.result.close(); resolve(); };
        };
      });
    }
    return JSON.stringify(out) + JSON.stringify({ ...localStorage });
  });
  expect(plain).not.toContain(name);

  // Whoever signs in next sends it.
  await context.setOffline(false);
  await page.unrouteAll();
  // The offline page goes back by itself; without a sign-in that ends at the sign-in page.
  await page.waitForURL(/\/sign-in/, { timeout: 20_000 });
  await signIn(page, "demo-reception");
  await expect.poll(async () => (await sql("select 1 from public.persons where name = $1", [name])).length, { timeout: 20_000 }).toBe(1);
});
