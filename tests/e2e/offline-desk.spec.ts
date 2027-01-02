import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { signIn } from "./helpers";
import { troubledDoor } from "./troubled-door";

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
interface Day { business_date: string; starts_at: string; ends_at: string; numbers: number[]; shifts: { shift_id: string; provider_id: string; counter: string | null; starts_at: string; ends_at: string }[] }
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
/** Everything this browser keeps for the site, as somebody who opens its files would read it. */
const everythingKept = (page: Page) => page.evaluate(async () => {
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
const isDesk = (u: URL) => u.pathname === "/api/desk";
const sending = (r: { method: () => string; postData: () => string | null }) => r.method() === "POST" && (r.postData() ?? "").includes('"send"');
async function signOut(page: Page) {
  await page.getByTestId("profile-menu").or(page.getByRole("button", { name: /Profile|Account|My profile/ })).first().click();
  await page.getByRole("button", { name: "Sign out" }).last().click();
}
const days = (page: Page) => page.evaluate(() => new Promise<Day[]>((resolve) => {
  const open = indexedDB.open("qudesk-desk-2");
  open.onsuccess = () => {
    const kv = open.result.transaction("kv").objectStore("kv");
    const last = kv.get("last_desk");
    last.onsuccess = () => {
      const desk = kv.get(`desk:${last.result as string}`);
      desk.onsuccess = () => { open.result.close(); resolve((desk.result as { days: Day[] } | undefined)?.days ?? []); };
    };
  };
}));

const setDays = (page: Page, to: Day[], saved_at: string) => page.evaluate(([d, at]) => new Promise<void>((resolve) => {
  const open = indexedDB.open("qudesk-desk-2");
  open.onsuccess = () => {
    const tx = open.result.transaction("kv", "readwrite");
    const kv = tx.objectStore("kv");
    kv.put(new Date(at).getTime(), "last_use");
    kv.get("last_desk").onsuccess = (e) => {
      const key = `desk:${(e.target as IDBRequest).result as string}`;
      kv.get(key).onsuccess = (x) => kv.put({ ...((x.target as IDBRequest).result as object), days: d, saved_at: at }, key);
    };
    tx.oncomplete = () => { open.result.close(); resolve(); };
  };
}), [to, saved_at] as const);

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
async function checkIn(page: Page, name: string, mobile = `9000${run()}`, signedIn = true) {
  await page.getByRole("button", { name: "Offline check-in" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await dialog.getByLabel("Number").fill(mobile);
  if (signedIn) await expect(dialog.getByTestId("consent-tick")).not.toBeChecked();
  else await expect(dialog.getByTestId("consent-tick")).toHaveCount(0);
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
  const [today] = await days(page);
  const id = run();
  await context.setOffline(true);
  const desk = page.url();

  // No test can move the server's clock, so the outage began yesterday: the branch's shift and numbers, what this
  // computer keeps, and its clock are all put one day back before anybody is checked in. Nothing is touched after that.
  const DAY = 24 * 3600_000;
  const [evening, morning] = [today!.shifts[0]!, today!.shifts.find((s) => s.counter !== today!.shifts[0]!.counter && s.provider_id !== today!.shifts[0]!.provider_id)!];
  const [y] = await sql<{ d: string }>("select (($1::date) - 1)::text d", [today!.business_date]);
  await sql(`update public.shifts o set status = 'cancelled' from public.shifts s where s.id = $1 and o.id <> s.id and o.status = 'active' and o.location_id = s.location_id
    and tstzrange(o.starts_at, o.ends_at) && tstzrange(s.starts_at - interval '1 day', s.ends_at - interval '1 day')`, [evening.shift_id]);
  const move = (n: number) => sql("update public.shifts set business_date = business_date + $2::int, starts_at = starts_at + make_interval(days => $2::int), ends_at = ends_at + make_interval(days => $2::int) where id = $1", [evening.shift_id, n]);
  await move(-1);
  try {
    // The same numbers yesterday, but for those an earlier run on this database has used.
    const given = await sql<{ n: number }>(`insert into public.token_reservations (entity_id, location_id, business_date, token_number, device_key)
      select r.entity_id, r.location_id, $1::date, r.token_number, r.device_key from public.token_reservations r join public.shifts s on s.id = $2 and s.location_id = r.location_id
      where r.business_date = $3 and r.token_number = any ($4) and not exists (select 1 from public.visits v where v.location_id = r.location_id and v.business_date = $1::date and v.token_number = r.token_number)
      on conflict (location_id, business_date, series, token_number) do update set device_key = excluded.device_key returning token_number n`, [y!.d, evening.shift_id, today!.business_date, today!.numbers]);
    const back1 = (iso: string) => new Date(new Date(iso).getTime() - DAY).toISOString();
    await setDays(page, [
      { ...today!, business_date: y!.d, starts_at: back1(today!.starts_at), ends_at: back1(today!.ends_at), numbers: given.map((x) => x.n).sort((a, b) => a - b), shifts: [{ ...evening, starts_at: back1(evening.starts_at), ends_at: back1(evening.ends_at) }] },
      { ...today!, shifts: [morning] },
    ], new Date(Date.now() - DAY).toISOString());
    await page.clock.setFixedTime(new Date(Date.now() - DAY));

    // Yesterday: the desk is opened with no connection at all, from its real address to the kept page.
    await page.goto(desk);
    await expect(page).toHaveURL(/\/offline-desk$/);
    await expect(page.getByRole("heading", { name: "No internet" })).toBeVisible();
    await checkIn(page, `Evening ${id}`);
    await expect(page.getByTestId("offline-last")).toContainText(`Evening ${id}`);
    await page.screenshot({ path: "test-results/screens/offline-page.png" });
    await page.goto("about:blank");

    // This morning, still offline. The night was longer than the sign-in lasts: no names, no consent, but people are checked in.
    await page.clock.setFixedTime(new Date());
    await page.goto(desk);
    await expect(page.getByTestId("signed-out-here")).toBeVisible();
    await expect(page.getByText(`Evening ${id}`)).toHaveCount(0);
    await checkIn(page, `Morning ${id}`, undefined, false);
    const made = await kept(page);
    expect(made.map((x) => x.business_date)).toEqual([y!.d, today!.business_date]);
    // Working on does not open what the night has closed.
    await page.reload();
    await expect(page.getByTestId("signed-out-here")).toBeVisible();
    await expect(page.getByText(`Morning ${id}`)).toHaveCount(0);
    await page.getByRole("button", { name: "Offline check-in" }).click();
    await expect(page.locator("#offline-find")).toHaveCount(0);
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

    // The connection is back: the page opens the full desk by itself and sends.
    await context.setOffline(false);
    await page.waitForURL((u) => u.pathname.startsWith("/w/"), { timeout: 25_000 });
    await expect(page.getByTestId("offline-report")).toContainText("2 offline check-ins were sent. 1 of them went into the earlier day it was made on", { timeout: 20_000 });
    expect(await kept(page)).toHaveLength(0);
    const rows = await sql<{ name: string; d: string; token_number: number; status: string }>(
      `select p.name, v.business_date::text d, v.token_number, v.status from public.visits v join public.persons p on p.id = v.person_id where p.name like $1 order by v.checked_in_at`, [`% ${id}`]);
    expect(rows.map((r) => [r.name, r.d, r.token_number, r.status])).toEqual([[`Evening ${id}`, y!.d, made[0]!.token_number, "closed"], [`Morning ${id}`, today!.business_date, made[1]!.token_number, "open"]]);
  } finally {
    await move(1);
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
  await page.route(isDesk, async (route) => {
    if (sending(route.request())) await held;
    await route.continue().catch(() => undefined);
  });
  const started = page.waitForRequest(sending);
  await back(page, context);
  await started;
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

test("one check-in that cannot be sent does not hold the others, and a line that is dead without saying so is noticed", async ({ page, context }) => {
  test.setTimeout(120_000);
  await openDesk(page);
  await drop(page, context);
  const id = run();
  await checkIn(page, `Stuck ${id}`);
  await checkIn(page, `Goes ${id}`);
  const [stuck] = await kept(page);
  await page.route(isDesk, (route) => ((route.request().postData() ?? "").includes(stuck!.cid) ? route.fulfill({ status: 500, body: "" }) : route.continue()));
  await back(page, context);
  const names = async () => (await sql<{ name: string }>("select name from public.persons where name like $1", [`% ${id}`])).map((r) => r.name);
  await expect.poll(names, { timeout: 20_000 }).toEqual([`Goes ${id}`]);
  await expect(page.getByText(`Stuck ${id}`).first()).toBeVisible();
  await expect(page.getByTestId("offline-banner")).toHaveCount(0);
  await page.unrouteAll();
  await expect.poll(names, { timeout: 80_000 }).toHaveLength(2);

  // The network looks fine, but nothing ever comes back.
  await page.route(isDesk, () => undefined);
  await expect(page.getByTestId("offline-banner")).toContainText("Offline", { timeout: 45_000 });
  await checkIn(page, `Dead line ${id}`);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await expect.poll(names, { timeout: 45_000 }).toContain(`Dead line ${id}`);
});

test("a clock that is ten hours ahead is named, and the check-in keeps the right time", async ({ page, context }) => {
  await page.clock.setFixedTime(new Date(Date.now() + 10 * 3600_000));
  // The daily sign-out is in five hours at the branch; on this computer that is long over.
  await page.route(isDesk, async (route) => {
    if (!(route.request().postData() ?? "").includes('"keep"')) return route.continue();
    const res = await route.fetch();
    const body = (await res.json()) as { data: { signed_out_at: string | null } };
    body.data.signed_out_at = new Date(Date.now() + 5 * 3600_000).toISOString();
    return route.fulfill({ response: res, json: body });
  });
  await openDesk(page);
  await expect(page.getByTestId("clock-wrong")).toContainText("600 minutes ahead");
  await drop(page, context);
  await checkIn(page, `Clock ${run()}`);
  const [c] = await kept(page);
  expect(Math.abs(new Date(c!.occurred_at).getTime() - Date.now())).toBeLessThan(60_000);
  expect(c!.business_date).toBe((await days(page))[0]!.business_date);
  await back(page, context);
  await expect(page.getByTestId("offline-report")).toBeVisible({ timeout: 20_000 });
});

test("what an earlier version of the desk had kept is sent, and no name of it stays readable", async ({ page, context }) => {
  await openDesk(page);
  const name = `Earlier ${run()}`;
  const [d] = await days(page);
  const [l] = await sql<{ id: string }>("select location_id id from public.shifts where id = $1", [d!.shifts[0]!.shift_id]);
  await context.setOffline(true);
  await page.evaluate((p) => new Promise<void>((resolve) => {
    const open = indexedDB.open("qudesk-desk", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("kv");
    open.onsuccess = () => {
      const tx = open.result.transaction("kv", "readwrite");
      tx.objectStore("kv").put([p], "pending");
      tx.objectStore("kv").put({ days: [{ bookings: [{ name: `Booked ${p.name}` }] }] }, `reservation:${p.location_id}`);
      tx.oncomplete = () => { open.result.close(); resolve(); };
    };
  }), { cid: crypto.randomUUID(), location_id: l!.id, token_number: d!.numbers[0]!, business_date: d!.business_date, occurred_at: new Date().toISOString(), shift_id: d!.shifts[0]!.shift_id, provider: "P", name, phone: `+919000${run()}`, headcount: 1, consent: true });
  expect(await everythingKept(page)).toContain(name);
  await context.setOffline(false);
  await page.reload();
  await expect.poll(async () => (await sql("select 1 from public.persons where name = $1", [name])).length, { timeout: 20_000 }).toBe(1);
  expect(await everythingKept(page)).not.toContain(name);
});

test("sign-out warns while check-ins wait, and leaves no readable name on the computer", async ({ page, context }) => {
  await openDesk(page);
  await drop(page, context);
  const name = `Waiting ${run()}`;
  await checkIn(page, name);
  // The connection is back, but this check-in cannot be sent yet.
  await page.route(isDesk, (route) => (sending(route.request()) ? route.abort() : route.continue()));
  await context.setOffline(false);
  await signOut(page);
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("1 check-in made without internet is still on this computer");
  await page.screenshot({ path: "test-results/screens/sign-out-warning.png" });
  await dialog.getByRole("button", { name: "Stay signed in" }).click();
  await expect(page.getByTestId("front-desk")).toBeVisible();
  await signOut(page);
  await page.getByTestId("sign-out-anyway").click();
  await page.waitForURL(/\/sign-in/);
  await expect(page.getByText(/1 check-in made without internet waits on this computer/)).toBeVisible();

  // Signed out and without internet: the offline page works, with no name on it.
  await context.setOffline(true);
  await page.goto("/offline-desk");
  await expect(page.getByTestId("offline-banner")).toContainText("1 waiting to send");
  await expect(page.getByText(name)).toHaveCount(0);
  expect(await everythingKept(page)).not.toContain(name);

  // Whoever signs in next sends it.
  await context.setOffline(false);
  await page.unrouteAll();
  // The offline page goes back by itself; without a sign-in that ends at the sign-in page.
  await page.waitForURL(/\/sign-in/, { timeout: 25_000 });
  await signIn(page, "demo-reception");
  await expect.poll(async () => (await sql("select 1 from public.persons where name = $1", [name])).length, { timeout: 20_000 }).toBe(1);
});

test("sign-out without internet locks the computer at once and ends the sign-in when the internet is back", async ({ page, context }) => {
  await openDesk(page);
  await drop(page, context);
  const name = `Closing ${run()}`;
  await checkIn(page, name);
  await signOut(page);
  await page.getByTestId("sign-out-anyway").click();
  await expect(page.getByTestId("signed-out-here")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(name)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  await page.getByRole("button", { name: "Offline check-in" }).click();
  await expect(page.locator("#offline-find")).toHaveCount(0);
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await context.setOffline(false);
  await page.waitForURL(/\/sign-in/, { timeout: 25_000 });
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in/);
  // Nothing was sent by a sign-in that somebody had ended.
  expect(await sql("select 1 from public.persons where name = $1", [name])).toEqual([]);
  await signIn(page, "demo-reception");
  await expect.poll(async () => (await sql("select 1 from public.persons where name = $1", [name])).length, { timeout: 20_000 }).toBe(1);
});

test("a sign-out on a dead line holds, also when the window is closed at once", async ({ page, context }) => {
  await openDesk(page);
  const desk = page.url();
  await context.route(isDesk, () => undefined);
  await signOut(page);
  await page.waitForTimeout(1_500);
  await page.close();
  await context.unrouteAll({ behavior: "ignoreErrors" });
  const next = await context.newPage();
  await next.goto(desk);
  await next.waitForURL(/\/sign-in/, { timeout: 20_000 });
  await next.goto("/");
  await expect(next).toHaveURL(/\/sign-in/);
});

test("a site in trouble, or too slow: the offline page opens once, people are checked in, and the desk comes back by itself", async ({ browser }) => {
  test.setTimeout(120_000);
  const door = await troubledDoor();
  const context = await browser.newContext({ baseURL: door.url, viewport: { width: 1366, height: 768 }, locale: "en-IN", timezoneId: "Asia/Kolkata" });
  try {
    const page = await context.newPage();
    await openDesk(page);
    const desk = page.url();
    door.state.mode = "fail";
    door.state.desk = 0;
    await page.goto(desk);
    await expect(page.getByRole("heading", { name: "No internet" })).toBeVisible();
    await expect(page.getByTestId("desk-slow")).toBeVisible();
    const name = `Trouble ${run()}`;
    await checkIn(page, name);
    await page.waitForTimeout(12_000);
    expect(door.state.desk).toBeLessThan(5);
    door.state.mode = "hang";
    await page.goto(desk);
    await expect(page.getByRole("heading", { name: "No internet" })).toBeVisible({ timeout: 20_000 });
    door.state.mode = "ok";
    await page.waitForURL((u) => u.pathname.startsWith("/w/"), { timeout: 40_000 });
    await expect.poll(async () => (await sql("select 1 from public.persons where name = $1", [name])).length, { timeout: 20_000 }).toBe(1);
  } finally {
    await context.close();
    door.close();
  }
});

test("sign-out also works on the page that opens without internet", async ({ page, context }) => {
  await openDesk(page);
  const desk = page.url();
  // Opened for the first time without internet, so nothing but what the computer keeps is there.
  await context.setOffline(true);
  await page.goto(desk);
  await expect(page.getByRole("heading", { name: "No internet" })).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByTestId("signed-out-here")).toBeVisible({ timeout: 20_000 });
  await context.setOffline(false);
  await page.waitForURL(/\/sign-in/, { timeout: 25_000 });
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in/);
});
