/** The console's work for the organisations, page by page, against the real database (v8.1 §24.6, §24.7, §24.10). */
import { randomInt } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ACTIONS } from "../../lib/console/activity";
import { addDays, termEnd } from "../../lib/console/format";
import { as as asUser, closeDb, makeOrg, type Org } from "./helpers";
import { Browser, codeNow, enter, nextCode, setUp, type Person } from "./console-browser";
import { sql } from "./console-helpers";

vi.mock("server-only", () => ({}));

let me: Person;
let b: Browser;
let org: Org;
let other: Org;
let number: string;
let today: string;
const tag = randomInt(1e9).toString(36);
const planA = `Plan ${tag} A`, planB = `Plan ${tag} B`;
const row = (name: string) => b.last!.html.split("<tr>").find((r) => r.includes(name))?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") ?? "";
/** Opens the page of the organisation and sends one of its forms, with a fresh code when one is asked. */
const act = async (what: string, values: Record<string, string>) => {
  if (!b.last?.html.includes(`action="/o/${number}/${what}"`)) await b.open(`/o/${number}`);
  return b.submit(`/o/${number}/${what}`, values);
};
const code = () => { nextCode(); return codeNow(me.secret); };
const stale = () => sql(`update private.console_sessions set confirmed_at = now() - interval '6 minutes'`);
const fresh = () => sql(`update private.console_sessions set confirmed_at = now()`);

beforeAll(async () => {
  org = await makeOrg("companies");
  other = await makeOrg("companies-other");
  number = (await sql(`select org_number, private.today_of(id)::text today from public.entities where id = $1`, [org.entityId]))[0].org_number;
  today = (await sql(`select private.today_of($1)::text d`, [org.entityId]))[0].d;
  me = await setUp("companies");
  b = await enter(me);
});
beforeEach(async () => { await sql(`delete from private.console_locks`); await fresh(); });
afterAll(closeDb);

describe("plans", () => {
  it("adds and changes a plan, and shows what every column means", async () => {
    await b.open("/plans/new");
    const values = { name: planA, price: "2,700", users: "3", counters: "2", displays: "1" };
    expect((await b.submit("/plans/new", values)).text).toContain("The plan is added");
    expect(row(planA)).toMatch(/₹2,700 3 2 1 No 0 Yes/);
    for (const h of ["Name", "Price for one Location a month", "Users included", "Counters included", "Displays included", "Can be chosen"]) expect(b.last!.html).toMatch(new RegExp(`<th scope="col">${h}`, "i"));
    await b.open("/plans/new");
    expect((await b.submit("/plans/new", { ...values, name: planA.toUpperCase() })).text).toContain("A plan with that name exists");
    expect((await b.submit("/plans/new", { ...values, name: planB, price: "12.345" })).text).toContain("2 decimals at most");
    // What was typed is still there.
    expect(b.last!.html).toContain(`value="${planB}"`);
    await b.submit("/plans/new", { price: "3000.50" });
    expect(row(planB)).toContain("₹3,000.50");
    const id = new RegExp(`/plans/([0-9a-f-]{36})">${planB}`).exec(b.last!.html)![1]!;
    await b.open(`/plans/${id}`);
    await b.submit(`/plans/${id}`, { price: "3000", ai: "on", active: "on" });
    expect(row(planB)).toMatch(/₹3,000 3 2 1 Yes 0 Yes/);
  });
});

describe("the list", () => {
  it("shows the asked columns, finds and filters, and nothing else of an organisation", async () => {
    const list = await b.open("/?q=companies");
    for (const h of ["Organisation", "Organisation ID", "Status", "Current plan", "Subscription term", "End date", "Payment dates", "Subscriber since"]) expect(list.html).toContain(`<th scope="col">${h}</th>`);
    expect(list.html).toContain(`data-copy="${number}"`);
    const names = await sql(`select u.full_name, u.email from public.users u where u.entity_id = $1`, [org.entityId]);
    for (const n of names) for (const v of [n.full_name, n.email]) expect(list.html).not.toContain(v);
    expect((await b.open(`/?q=${number}`)).text).toContain("1 organisation ");
    expect((await b.open(`/?q=${number}&status=suspended`)).text).toContain("Nothing fits");
    expect((await b.open("/?q=%27%25_<b>")).html).not.toContain("<b>");
    expect((await b.open("/?page=9999999999999&plan=nothing")).text).toContain("Nothing fits");
  });
});

describe("adding an organisation", () => {
  it("goes from the plan to a Super Admin whose sign-in is made ready by itself", async () => {
    await b.open("/add");
    const values = { name: `New ${tag}`, slug: `new-${tag}`, location_name: "First", location_phone: "+91 484 000 0001", location_email: "first@example.test", admin_name: "Asha Test", admin_username: `asha.${tag}`, admin_email: `asha-${tag}@example.test` };
    expect((await b.submit("/add", { ...values, slug: "No good!" })).text).toMatch(/link|slug|name/i);
    expect(b.last!.html).toContain(`value="asha-${tag}@example.test"`);
    expect((await b.submit("/add", { ...values, location_word: "Outlet" })).text).toContain("more than one");
    const plan = new RegExp(`value="([0-9a-f-]{36})"[^>]*>${planA}`).exec(b.last!.html)![1]!;
    for (const missing of [{ location_phone: "" }, { location_email: "" }]) expect((await b.submit("/add", { ...values, plan, location_word: "", location_word_plural: "", ...missing })).text).toContain("contact number and email");
    const done = await b.submit("/add", { ...values, plan, location_word: "", location_word_plural: "" });
    expect(done.path).toMatch(/^\/o\/\d{10}$/);
    expect(done.text).toContain("Give the Super Admin their username");
    expect(done.text).toContain(`Plan ${planA}`);
    const r = (await sql(`select e.location_word, e.location_word_plural, u.status, (select count(*)::int from private.auth_provisioning a where a.user_id = u.id) waiting, s.term_start::text a, s.term_end::text z
      from public.entities e join public.users u on u.entity_id = e.id join public.subscriptions s on s.entity_id = e.id where e.slug = $1`, [`new-${tag}`]))[0];
    expect(r).toMatchObject({ location_word: "Location", location_word_plural: "Locations", status: "invited", waiting: 1, z: termEnd(r.a, 1) });
    expect((await sql(`select l.phone, l.email from public.locations l join public.entities e on e.id = l.entity_id where e.slug = $1`, [`new-${tag}`]))[0]).toEqual({ phone: "+914840000001", email: "first@example.test" });
  });

  it("never ends at a wall: with no plan to choose it leads to making one", async () => {
    await sql(`create temp table was_active as select id from public.plans where active; `);
    await sql(`update public.plans set active = false`);
    const r = await b.open("/add");
    await sql(`update public.plans set active = true where id in (select id from was_active)`);
    await sql(`drop table was_active`);
    expect(r.html).toContain('<a href="/plans/new">Create a plan</a>');
    expect(r.html).not.toContain('action="/add"');
  });
});

describe("terms and payments", () => {
  it("changes the plan from today and ends the running term yesterday", async () => {
    await b.open(`/o/${number}`);
    const plan = new RegExp(`value="([0-9a-f-]{36})"[^>]*>${planA}`).exec(b.last!.html)![1]!;
    expect((await act("plan", { plan, plan_end: addDays(today, -1) })).text).toContain("end date is before the start");
    expect((await act("plan", { plan, plan_end: termEnd(today, 1) })).text).toContain("The new plan counts from today");
    expect(b.last!.text).toContain(`Plan ${planA}`);
    // The price for every location, and what is used of the plan (D-0372).
    expect(b.last!.text).toContain("₹2,700 for each location a month, 1 location: ₹2,700 a month, without GST.");
    expect(b.last!.text).toMatch(/Users\s+1\s+3\s+Can be added/);
    const terms = await sql(`select status, term_end::text z from public.subscriptions where entity_id = $1 order by created_at`, [org.entityId]);
    expect(terms.at(-1)).toEqual({ status: "active", z: termEnd(today, 1) });
    expect(terms.slice(0, -1).every((x) => x.status !== "active")).toBe(true);
  });

  it("adds the next term, refuses one that overlaps, and takes a wrong one back", async () => {
    const next = addDays(termEnd(today, 1), 1);
    expect((await act("term", { start: addDays(next, -3), end: termEnd(next, 1) })).text).toContain("must start after the last one ends");
    expect((await act("term", { start: next, end: termEnd(next, 1) })).text).toContain("The term is added");
    expect((await b.open(`/?q=${number}`)).text).toContain("Next term to");
    expect((await act("take-back", { take_back_reason: "Typed wrongly" })).text).toContain("The term is taken back");
    expect(b.last!.html).not.toContain(`action="/o/${number}/take-back"`);
    // Both logs keep the days themselves.
    const kept = await sql(`select detail d from private.platform_audit where action = 'subscription.term_added' union all select diff from public.audit_logs where action = 'subscription.term_added' and entity_id = $1`, [org.entityId]);
    expect(kept).toEqual(Array(2).fill({ d: { term_start: next, term_end: termEnd(next, 1) } }));
  });

  it("a term from before without an end is open again when the next one is taken back", async () => {
    const old = await makeOrg("companies-open");
    const no = old.orgNumber;
    await sql(`update public.subscriptions set plan_name = null, term_start = null, term_end = null, started_at = now() - interval '20 days', ends_at = null where entity_id = $1`, [old.entityId]);
    await b.open(`/o/${no}`);
    const start = addDays(today, 5);
    await b.submit(`/o/${no}/term`, { start, end: termEnd(start, 12) });
    expect(b.last!.text).toContain("12 months");
    const first = () => sql(`select term_end::text z from public.subscriptions where entity_id = $1 order by created_at limit 1`, [old.entityId]);
    expect(await first()).toEqual([{ z: addDays(start, -1) }]);
    await b.submit(`/o/${no}/take-back`, { take_back_reason: "Typed wrongly" });
    expect(await first()).toEqual([{ z: null }]);
  });

  it("does not drop a term that is paid when the plan changes, and ended terms stay ended", async () => {
    const paid = await makeOrg("companies-paid");
    const no = paid.orgNumber;
    await sql(`update public.subscriptions set term_start = term_start - 10 where entity_id = $1`, [paid.entityId]);
    await b.open(`/o/${no}`);
    const plan = new RegExp(`value="([0-9a-f-]{36})"[^>]*>${planA}`).exec(b.last!.html)![1]!;
    const start = addDays(termEnd(addDays(today, 0), 1), 1);
    await b.submit(`/o/${no}/term`, { start, end: termEnd(start, 12) });
    const next = new RegExp(`<option value="([0-9a-f-]{36})">[^<]*${start.slice(0, 4)}`).exec(b.last!.html.split('name="for"')[1]!)![1]!;
    await b.submit(`/o/${no}/payment`, { amount: "32400", reference: `UTR next ${tag}`, for: next });
    expect(b.last!.text).toContain("The payment is recorded");
    expect((await b.submit(`/o/${no}/plan`, { plan })).text).toContain("begins today or later is paid");
    await b.submit(`/o/${no}/reverse`, { reverse_reason: "Moves to the new plan" });
    expect((await b.submit(`/o/${no}/plan`, { plan })).text).toContain("The new plan counts from today");
    await sql(`select private.emergency_suspend($1, true, 'A test of it'), private.emergency_suspend($1, false, 'A test of it')`, [no]);
    expect((await sql(`select status from public.subscriptions where entity_id = $1 order by status`, [paid.entityId])).map((x) => x.status)).toEqual(["active", "cancelled", "ended"]);
  });

  it("records a payment of 2,700 that only its own Super Admin sees", async () => {
    const form = { paid_on: today, amount: "2,700", reference: `UTR ${tag}` };
    expect((await act("payment", { ...form, reference: "4111 1111 1111 1111" })).text).toContain("looks like a card number");
    for (const reference of ["Card 4111 1111 1111 1111", "4111.1111.1111.1111", "no 4111/1111/1111/1111 ok"]) expect([reference, (await act("payment", { ...form, reference })).text.includes("looks like a card number")]).toEqual([reference, true]);
    // A transfer reference of a bank is no card, also when its digits pass the check of one by chance.
    const [{ cards }] = await sql(`select count(*) filter (where private.looks_like_card('ABCDR5' || to_char(date '2027-01-01' + i, 'YYYYMMDD') || lpad((i * 7919)::text, 8, '0')))::int cards from generate_series(1, 300) i`);
    expect(cards).toBe(0);
    expect((await act("status", { status_reason: "Paid with 4111-1111-1111-1111" })).text).toContain("looks like a card number");
    expect((await act("payment", { ...form, paid_on: addDays(today, 1) })).text).toContain("can't be in the future");
    expect((await act("payment", { ...form, amount: "0" })).text).toContain("amount above 0");
    const cid = /action="\/o\/\d+\/payment"><input type="hidden" name="cid" value="([^"]+)"/.exec(b.last!.html)![1]!;
    expect((await act("payment", form)).text).toContain("The payment is recorded");
    // The same press again changes nothing, a second payment with this reference is refused.
    expect((await act("payment", { ...form, cid })).text).toContain("The payment is recorded");
    expect((await act("payment", form)).text).toContain("recorded already");
    await b.open(`/?q=${number}`);
    expect(b.last!.html).toContain(`href="/o/${number}#payments"`);

    const mine = await asUser(org.adminId, async (c) => (await c.query(`select public.my_subscription() s`)).rows[0].s);
    // The website from before reads the two old names.
    expect(mine.plan).toMatchObject({ started_at: today, ends_at: termEnd(today, 1), term_start: today });
    expect(mine.payments).toEqual([expect.objectContaining({ amount: 2700, currency: "INR", paid_on: today, plan: planA })]);
    const theirs = await asUser(other.adminId, async (c) => (await c.query(`select public.my_subscription() s`)).rows[0].s);
    expect(theirs.payments).toEqual([]);
    for (const t of ["payments", "plans", "subscriptions", "platform_admins"]) {
      expect([t, await asUser(org.adminId, async (c) => (await c.query(`select count(*)::int n from public.${t}`)).rows[0].n)]).toEqual([t, 0]);
    }
  });

  it("marks a wrong payment, and keeps the line", async () => {
    expect((await act("reverse", { reverse_reason: "no" })).status).toBe(400);
    expect((await act("reverse", { reverse_reason: "Typed for the wrong one" })).text).toContain("The payment is marked as wrong");
    expect(b.last!.text).toMatch(/₹2,700 .*Marked as wrong/);
    const mine = await asUser(org.adminId, async (c) => (await c.query(`select public.my_subscription() s`)).rows[0].s);
    expect(mine.payments).toEqual([]);
  });
});

describe("access", () => {
  it("asks for a code when the last one is older than 5 minutes, and changes nothing without it", async () => {
    await stale();
    await b.open(`/o/${number}`);
    const reason = { status_reason: "Asked by the owner" };
    await expect(b.submit(`/o/${number}/status`, reason)).rejects.toThrow("step_code");
    const status = async () => (await sql(`select status from public.entities where id = $1`, [org.entityId]))[0].status;
    expect((await b.submit(`/o/${number}/status`, { ...reason, step_code: "000000" })).text).toContain("That code is not right");
    expect(await status()).toBe("active");
    expect((await b.submit(`/o/${number}/status`, { ...reason, step_code: code() })).text).toContain("shut out from their next click");
    expect(await status()).toBe("suspended");
    // The code counts for 5 minutes, so the next change does not ask.
    expect((await act("status", reason)).text).toContain("Active again");
    expect(await status()).toBe("active");
  });

  it("gives a Super Admin only where there is none", async () => {
    const name = (await sql(`select username from public.users where id = $1`, [org.adminId]))[0].username;
    expect((await act("rescue", { username: name, rescue_reason: "They lost it" })).text).toContain("has an active Super Admin");
    expect(b.last!.html).toContain(`value="${name}"`);
  });

  it("opens a support view that shows no person, and tells both logs", async () => {
    await act("support", { support_reason: "A screen shows the wrong time" });
    expect(b.last!.text).toContain("Read only");
    for (const n of await sql(`select full_name, username, email from public.users where entity_id = $1`, [org.entityId])) for (const v of [n.full_name, n.username, n.email]) expect(b.last!.html).not.toContain(v);
    // The same page again within 5 minutes is one view; later it is a new one.
    const views = async () => (await sql(`select count(*)::int n from private.platform_audit where action = 'support.accessed' and org_number = $1`, [number]))[0].n;
    await b.open(`/o/${number}`);
    const cid = /support"><input type="hidden" name="cid" value="([^"]+)"/.exec(b.last!.html)![1]!;
    const again = () => b.send("POST", `/o/${number}/support`, { cid, support_reason: "A screen shows the wrong time" });
    await again(); await again();
    expect(await views()).toBe(2);
    await sql(`update private.action_receipts set result = result || jsonb_build_object('at', now() - interval '6 minutes') where client_event_id = $1`, [cid]);
    await again();
    expect(await views()).toBe(3);
    expect(await sql(`select distinct diff ->> 'reason' r from public.audit_logs where entity_id = $1 and action = 'support.accessed'`, [org.entityId])).toEqual([{ r: "A screen shows the wrong time" }]);
  });
});

describe("the console's log", () => {
  it("has words for every line it can write", async () => {
    const used = await sql(`select distinct (regexp_matches(pg_get_functiondef(p.oid), 'console_log\\([^,]+, ''([a-z_]+\\.[a-z_]+)''', 'g'))[1] a from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') and p.prokind = 'f'`);
    expect(used.length).toBeGreaterThan(15);
    expect(used.map((x) => x.a).filter((a) => !ACTIONS[a])).toEqual([]);
    const seen = await sql(`select distinct action a from private.platform_audit`);
    expect(seen.map((x) => x.a).filter((a) => !ACTIONS[a])).toEqual([]);
    const page = await b.open("/activity");
    for (const w of ["Recorded a payment", "Suspended", "Made active again", "Opened a support view", "Added a plan", "Asked by the owner", "Amount: 2700"]) expect(page.text).toContain(w);
  });

  it("answers an unknown ID and plan with a plain page", async () => {
    expect((await b.open("/o/0000000000")).status).toBe(404);
    expect((await b.open("/plans/00000000-0000-0000-0000-000000000000")).status).toBe(404);
    expect((await b.open("/settings")).status).toBe(404);
  });
});
