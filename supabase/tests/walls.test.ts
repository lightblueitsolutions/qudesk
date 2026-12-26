/**
 * The walls inside the database (D-0285): between companies, between branches, and between the
 * counters and waiting areas of one branch. Reading is checked like writing.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asClaims, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, roleId, signedIn, type Org } from "./helpers";

type Row = Record<string, unknown>;
type Json = Record<string, unknown> & { [k: string]: never };
const sql = async (q: string, args: unknown[] = []) => (await (await db()).query(q, args)).rows as Record<string, unknown>[];
const run = async <T = Json>(user: string, fn: string, args: unknown[], commit = false): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await as(user, (c) => c.query(`select public.${fn}(${ph}) r`, args), { commit });
  return r.rows[0].r as T;
};
const call = <T = Json>(user: string, fn: string, args: unknown[]) => run<T>(user, fn, args, true);
const make = async (admin: string, fn: string, args: unknown[]) => (await call<{ id: string }>(admin, fn, args)).id;

const offset = Math.max(-11, Math.min(12, 12 - new Date().getUTCHours()));
const zone = offset === 0 ? "Etc/GMT" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
const local = (deltaMin: number) => {
  const d = new Date(Date.now() + offset * 3600_000 + deltaMin * 60_000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};

/** One branch with every kind of thing in it, and a day already going on. */
interface Branch {
  location: string; hall: string; hall2: string; front: string; service: string; service2: string; touch: string; touch2: string;
  entry: string; stage: string; stage2: string; provider: string; provider2: string; shift: string; shift2: string; pipeline: string; pipeline2: string;
  visit: string; queueEntry: string; waiting: string; order: string; booking: string; contact: string; person: string; event: string;
  display: string; tag: string; link: string; provUser: string; provUser2: string; phone: string; name: string;
}
const UUIDS = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
let phoneN = Math.floor(Math.random() * 8000) * 1000;
const newPhone = () => `+9197${String(10_000_000 + phoneN++).padStart(8, "0")}`;

async function buildBranch(org: Org, location: string, tag: string): Promise<Branch> {
  const a = org.adminId;
  await sql(`update public.locations set time_zone = $2, day_start_hour = 0, token_start = 1 where id = $1`, [location, zone]);
  const today = (await sql(`select private.business_date($1)::text d`, [location]))[0]!.d as string;
  const [provUser, provUser2] = [await makeUser(org, "provider", [location]), await makeUser(org, "provider", [location])];
  const hall = await make(a, "save_hall", [cid(), location, null, { name: `Hall one ${tag}`, seats: 20 }]);
  const hall2 = await make(a, "save_hall", [cid(), location, null, { name: `Hall two ${tag}`, seats: 20 }]);
  const counter = (name: string, type: string, extra: Row = {}) => make(a, "save_counter", [cid(), location, null, { name: `${name} ${tag}`, type, ...extra }]);
  const front = await counter("Reception", "front_desk");
  const service = await counter("Desk 1", "service", { default_hall_id: hall });
  const service2 = await counter("Desk 2", "service", { default_hall_id: hall2 });
  const touch = await counter("Document check", "touchpoint");
  const touch2 = await counter("Photo point", "touchpoint");
  const entry = await counter("Issue desk", "pipeline");
  const stage = await counter("Preparation", "pipeline");
  const stage2 = await counter("Packing", "pipeline");
  const provider = await make(a, "save_provider", [cid(), null, { name: `Leena ${tag}`, target_minutes: 13, location_ids: [location], user_id: provUser }]);
  const provider2 = await make(a, "save_provider", [cid(), null, { name: `Arjun ${tag}`, target_minutes: 10, location_ids: [location], user_id: provUser2 }]);
  const shift = (c: string, p: string) => make(a, "save_shift", [cid(), location, null,
    { date: today, start: local(-60), end: local(300), counter_id: c, provider_id: p, walkin_cap: "200", walkin_block: "soft" }]);
  const [s1, s2] = [await shift(service, provider), await shift(service2, provider2)];
  const pipe = (name: string, c: string) => make(a, "save_pipeline", [cid(), location, null,
    { name: `${name} ${tag}`, stages: ["Yet to start", "Preparing", "Ready"].map((n) => ({ name: n, counter_id: c })), entry_counter_ids: [entry] }]);
  const pipeline = await pipe("Kit issue", stage);
  const pipeline2 = await pipe("Card print", stage2);
  const display = await make(a, "save_display", [cid(), location, null, { name: `TV ${tag}`, counter_ids: [service] }]);
  const tagId = await make(a, "save_tag", [cid(), null, { name: `Urgent ${tag}`, colour: "red" }]);
  const link = await make(a, "save_booking_link", [cid(), location, null, { label: `Link ${tag}` }]);
  const phone = newPhone();
  const name = `Visitor of ${tag}`;
  const walk = (p: Row) => call<{ visit_id: string; queue_entry_id: string }>(a, "walk_in", [cid(), { shift_id: s1, source_counter_id: front, override_reason: "Test", ...p }]);
  const t1 = await walk({ phone, name });
  const t2 = await walk({ phone: newPhone(), name: `Second of ${tag}` });
  await call(a, "call_token", [cid(), service, t1.queue_entry_id]);
  await call(a, "call_token", [cid(), service, t2.queue_entry_id]);
  const t3 = await walk({ phone: newPhone(), name: `Third of ${tag}` });
  await call(a, "tap", [cid(), touch, t1.visit_id]);
  const order = (await call<{ order_id: string }>(a, "create_order", [cid(), pipeline, t1.visit_id, entry])).order_id;
  const bracket = (await sql(`select (starts_at + interval '4 hours 30 minutes')::text t from public.shifts where id = $1`, [s1]))[0]!.t as string;
  const booking = (await call<{ booking_id: string }>(a, "book", [cid(), { phone: newPhone(), name: `Booked of ${tag}`, shift_id: s1, bracket_start: bracket, source_counter_id: front }])).booking_id;
  const v = (await sql(`select p.id person, p.contact_id contact from public.visits v join public.persons p on p.id = v.person_id where v.id = $1`, [t1.visit_id]))[0]!;
  const event = (await sql(`select id from public.events where visit_id = $1 and kind = 'touch.tapped'`, [t1.visit_id]))[0]!.id as string;
  return {
    location, hall, hall2, front, service, service2, touch, touch2, entry, stage, stage2, provider, provider2, shift: s1, shift2: s2, pipeline, pipeline2,
    visit: t1.visit_id, queueEntry: t1.queue_entry_id, waiting: t3.queue_entry_id, order: order as string, booking: booking as string, contact: v.contact, person: v.person, event,
    display, tag: tagId, link, provUser, provUser2, phone, name,
  };
}

let org: Org;
let other: Org;
let a1: Branch;
let a2: Branch;
let b: Branch;
/** People of the first branch. */
let desk: string;
let deskMasked: string;
let operator: string;
let tpUser: string;
let entryUser: string;
let stageUser: string;
let manager: string;
let viewer: string;
let manager2: string;

/** A role of the company with exactly these permissions, and a person in it. */
async function person(name: string, permissions: string[], locations: string[]): Promise<string> {
  const role = await make(org.adminId, "save_role", [cid(), null, `${name} ${randomUUID().slice(0, 6)}`, "", permissions, null, "assigned"]);
  const u = await makeUser(org, "viewer", locations);
  await sql(`update public.users set role_id = $2 where id = $1`, [u, role]);
  return u;
}
const assign = (user: string, location: string, counters: string[], halls: string[] = []) =>
  call(org.adminId, "set_user_assignments", [cid(), user, location, counters, halls]);

beforeAll(async () => {
  org = await makeOrg("wallsa");
  other = await makeOrg("wallsb");
  const second = await make(org.adminId, "create_location", [cid(), { name: "Second", location_code: "02", phone: "+914840000002", email: "second@example.invalid" }]);
  a1 = await buildBranch(org, org.locationId, "A1");
  a2 = await buildBranch(org, second, "A2");
  b = await buildBranch(other, other.locationId, "B");
  desk = await makeUser(org, "front_desk", [a1.location]);
  operator = await makeUser(org, "front_desk_queue", [a1.location]);
  tpUser = await makeUser(org, "touchpoint", [a1.location]);
  entryUser = await makeUser(org, "pipeline_entry", [a1.location]);
  stageUser = await makeUser(org, "pipeline_stage", [a1.location]);
  manager = await makeUser(org, "branch_manager", [a1.location]);
  manager2 = await makeUser(org, "branch_manager", [a2.location]);
  viewer = await makeUser(org, "viewer", [a1.location]);
  const owner = await makeUser(org, "touchpoint", [a1.location]);
  const owner2 = await makeUser(org, "pipeline_stage", [a1.location]);
  deskMasked = await person("Desk without numbers", ["bookings.view", "bookings.create", "visits.view", "visits.create", "visits.walk_in"], [a1.location]);
  await assign(operator, a1.location, [], [a1.hall]);
  await assign(tpUser, a1.location, [a1.touch]);
  await assign(owner, a1.location, [a1.touch2]);
  await assign(stageUser, a1.location, [a1.stage]);
  await assign(owner2, a1.location, [a1.stage2]);
}, 120_000);
afterAll(closeDb);

// ---------------------------------------------------------------- between companies

/** Which of the other company's numbers to try for a parameter, by its name. */
function candidates(param: string, x: Branch, o: Org): string[] {
  const p = param.replace(/^p_/, "").replace(/_ids?$/, "");
  const by: Record<string, string[]> = {
    location: [x.location], counter: [x.front, x.service, x.touch, x.entry, x.stage], from_counter: [x.touch, x.entry], hall: [x.hall], visit: [x.visit], entry: [x.waiting],
    booking: [x.booking], shift: [x.shift], to_shift: [x.shift2], pipeline: [x.pipeline], order: [x.order], contact: [x.contact], person: [x.person],
    keep: [x.person], drop: [x.person], event: [x.event], display: [x.display], tag: [x.tag], link: [x.link], provider: [x.provider],
    user: [x.provUser, o.adminId], p_user: [x.provUser], entity: [o.entityId], default_hall: [x.hall], source_counter: [x.front], role: [], scope: [x.location, x.front, x.display, x.provUser],
  };
  return by[p] ?? [];
}

/**
 * Asks every function as `user`, once with the first branch's own numbers and then with one number
 * swapped at a time: for one of `theirs`, and for one that exists nowhere. `differs` lists the calls
 * where the two were told apart; `own` holds the answers to the user's own numbers.
 */
async function everyFunctionSwapped(user: string, theirs: Branch, theirOrg: Org) {
  const fns = await sql(`select p.proname f, p.proretset srf, p.proargnames[1:p.pronargs] names,
      array(select format_type(t, null) from unnest(p.proargtypes::oid[]) with ordinality x(t, n) order by n) types,
      array(select distinct m[1] from regexp_matches(p.prosrc, '''([a-z_]+_ids?)''', 'g') m) keys
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f' and has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute') order by 1`) as unknown as
    { f: string; srf: boolean; names: string[] | null; types: string[]; keys: string[] }[];
  expect(fns.length).toBeGreaterThan(120);
  const role = { mine: await roleId(org.entityId, "front_desk"), theirs: await roleId(theirOrg.entityId, "front_desk") };
  const today = (await sql(`select private.business_date($1)::text d`, [a1.location]))[0]!.d as string;
  const bracket = (await sql(`select (starts_at + interval '5 hours')::text t from public.shifts where id = $1`, [a1.shift]))[0]!.t as string;
  const theirsOf = (p: string) => (/role/.test(p) ? (theirOrg === org ? [] : [role.theirs]) : candidates(p, theirs, theirOrg));
  const mineOf = (p: string) => (/role/.test(p) ? role.mine : candidates(p, a1, org)[0] ?? randomUUID());
  const text: Record<string, unknown> = {
    p_q: "a", p_kind: "counter", p_code: "same_day_too_soon", p_report: "wait", p_status: "deactivated", p_reason: "Test reason", p_level: "location",
    p_key: "queue.recall_limit", p_name: "Someone", p_username: "someone.new", p_period: "today", p_body: "Hello", p_phone: "+919800000001", p_location_scope: "assigned", p_language: "en",
  };
  // Enough of a filled-in form for the numbers in it to be looked at.
  const form: Row = {
    name: "Something", label: "Something", phone: "+919800000002", full_name: "Someone New", username: `new_${randomUUID().slice(0, 8)}`, email: "someone.new@example.test",
    type: "service", colour: "red", date: today, start: "05:00", end: "05:30", weekday: 1, start_time: "05:00", end_time: "05:30", period: "today",
    prompt: "wait_gap", answer: "shown", override_reason: "Test reason", bracket_start: bracket, stages: [{ name: "One", counter_id: a1.stage }, { name: "Two", counter_id: a1.stage }],
  };
  const known = new Set([a1, a2, b].flatMap((x) => Object.values(x) as string[]).concat(org.adminId, other.adminId, org.entityId, other.entityId));
  const differs: string[] = [];
  const own: { f: string; out: string }[] = [];
  let tried = 0;
  await asClaims(await signedIn(user), async (c) => {
    const ask = async (f: (typeof fns)[number], args: unknown[], hide: string) => {
      await c.query("savepoint w");
      let out: string;
      let ok = true;
      try {
        const ph = f.types.map((t, i) => `$${i + 1}::${t}`).join(", ");
        const r = (await c.query(`select ${f.srf ? "to_jsonb(x) r from" : ""} public.${f.f}(${ph}) ${f.srf ? "x" : "r"}`, args)).rows;
        out = JSON.stringify(r.map((x) => x.r));
        ok = !/"refused":/.test(out);
      } catch (e) { out = (e as Error).message; ok = false; }
      await c.query("rollback to savepoint w");
      // Numbers made on the spot (a new record's id) differ between two calls that both do the same thing.
      return { ok, out: out.replaceAll(hide, "THE NUMBER").replace(UUIDS, (u) => (known.has(u) ? u : "NEW")) };
    };
    for (const f of fns) {
      const names = f.names ?? [];
      const filled = (k: string, v: string) => (/ids$/.test(k) ? [v] : v);
      const base = f.types.map((t, i) => {
        const n = names[i] ?? "";
        if (n === "p_client_event_id") return randomUUID();
        if (t === "uuid") return mineOf(n);
        if (t === "uuid[]") return [mineOf(n)];
        if (t === "jsonb") return JSON.stringify({ ...form, ...Object.fromEntries((f.keys ?? []).map((k) => [k, filled(k, mineOf(k))])) });
        if (t === "date") return today;
        if (t === "boolean") return true;
        if (/int|numeric/.test(t)) return 1;
        if (t === "text[]") return [];
        if (/timestamp/.test(t)) return null;
        return text[n] ?? "x";
      });
      const trial = async (label: string, id: string, put: (id: string) => unknown[]) => {
        const nowhere = randomUUID();
        tried++;
        const [x, y] = [await ask(f, put(id), id), await ask(f, put(nowhere), nowhere)];
        // Inside one company a refusal may say why; between companies even the refusal is the same.
        if (x.ok !== y.ok || (x.out !== y.out && (x.ok || theirOrg !== org))) differs.push(`${f.f}(${label}): ${x.out.slice(0, 160)} <> ${y.out.slice(0, 160)}`);
      };
      for (let i = 0; i < f.types.length; i++) {
        const n = names[i] ?? "";
        const t = f.types[i]!;
        if (n === "p_client_event_id") continue;
        if (t === "uuid" || t === "uuid[]") {
          for (const id of theirsOf(n)) {
            const put = (v: string) => (t === "uuid" ? v : [v]);
            await trial(n, id, (v) => base.map((x, k) => (k === i ? put(v) : x)));
            // The same number, with every other one unset as a screen may leave it.
            const unset = (k: number) => f.types[k] === "uuid" && names[k] !== "p_client_event_id" && names[k] !== "p_location_id";
            await trial(`${n} alone`, id, (v) => base.map((x, k) => (k === i ? put(v) : unset(k) ? null : x)));
          }
        } else if (t === "jsonb") {
          for (const key of f.keys ?? []) {
            for (const id of theirsOf(key)) {
              const obj = JSON.parse(base[i] as string) as Row;
              await trial(`${n}.${key}`, id, (v) => base.map((x, k) => (k === i ? JSON.stringify({ ...obj, [key]: filled(key, v) }) : x)));
            }
          }
        }
      }
      const mine = await ask(f, base, "-");
      if (mine.ok) own.push({ f: f.f, out: mine.out });
    }
  });
  if (process.env.SHOW_WALLS) console.log(`ANSWERED ${tried} ${own.map((x) => x.f).join(" ")}`);
  return { differs, own, tried };
}

describe("another company's numbers", () => {
  it("are answered exactly like numbers that do not exist, counts included, in every function", async () => {
    const r = await everyFunctionSwapped(org.adminId, b, other);
    expect(r.differs).toEqual([]);
    expect(r.tried).toBeGreaterThan(200);
    // The same calls with the company's own numbers do get answers, so silence above means something.
    expect(r.own.length).toBeGreaterThan(40);
    expect(r.own.filter((x) => / B"|\bof B\b/.test(x.out)).map((x) => x.f)).toEqual([]);
  }, 120_000);

  it("give no desk counts for another company's counter", async () => {
    const mine = await run<{ desk: { walk_ins: number } }>(desk, "front_desk_view", [a1.location, a1.front]);
    expect(mine.desk.walk_ins).toBe(3);
    expect(await errorOf(run(desk, "front_desk_view", [a1.location, b.front]))).toBe("invalid_counter");
    expect(await errorOf(run(org.adminId, "front_desk_view", [a1.location, b.front]))).toBe("invalid_counter");
    expect(await errorOf(run(org.adminId, "front_desk_view", [a1.location, a2.front]))).toBe("invalid_counter");
  });

  it("show nothing in any table", async () => {
    const tables = await sql(`select c.relname t from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attname = 'entity_id'
      where n.nspname = 'public' and c.relkind in ('r', 'p') order by 1`);
    const seen = await as(org.adminId, async (c) => {
      const out: string[] = [];
      for (const { t } of tables) if ((await c.query(`select 1 from public.${t} where entity_id = $1 limit 1`, [other.entityId])).rowCount) out.push(t as string);
      return out;
    });
    expect(seen).toEqual([]);
  });
});

// ---------------------------------------------------------------- between branches

const tableRows = (user: string, q: string, args: unknown[] = []) => as(user, async (c) => (await c.query(q, args)).rows as Record<string, unknown>[]);

describe("other branches of the same company", () => {
  it("give a branch manager nothing by their numbers, and never turn up in an answer about the own branch", async () => {
    const r = await everyFunctionSwapped(manager, a2, org);
    // Tags are one list for the whole company, so a tag is nobody's branch.
    expect(r.differs.filter((x) => !/^(delete|save|set)_tag\(p_tag_id/.test(x))).toEqual([]);
    expect(r.own.length).toBeGreaterThan(30);
    const theirs = Object.entries(a2).filter(([k]) => k !== "tag").map(([, v]) => v as string);
    const shows = (out: string) => / A2"|of A2/.test(out.replaceAll("Urgent A2", "")) || theirs.some((id) => out.includes(id));
    expect(r.own.filter((x) => shows(x.out)).map((x) => x.f)).toEqual([]);
  }, 120_000);

  it("raw history and visitors' names are not read from the tables by anyone", async () => {
    for (const u of [viewer, desk, manager, org.adminId]) {
      for (const t of ["events", "persons", "contacts", "visits", "queue_entries", "provider_messages", "pipeline_orders", "offline_replays", "token_reservations", "shift_call_list"]) {
        const rows = await tableRows(u, `select id from public.${t}`).catch((e: Error) => (/permission denied/.test(e.message) ? [] : Promise.reject(e)));
        expect([t, rows]).toEqual([t, []]);
      }
    }
  });

  it("what a branch manager reads from the tables stops at the branch", async () => {
    const seen = async (t: string, col: string, theirs: string[]) => (await tableRows(manager, `select ${col} x from public.${t}`)).map((r) => r.x as string).filter((x) => theirs.includes(x));
    const c2 = [a2.front, a2.service, a2.service2, a2.touch, a2.touch2, a2.entry, a2.stage, a2.stage2];
    await call(org.adminId, "set_counter_halls", [cid(), a2.front, [a2.hall]]);
    await call(org.adminId, "set_user_assignments", [cid(), manager2, a2.location, [a2.front], [a2.hall]]);
    expect(await seen("counters", "id", c2)).toEqual([]);
    expect(await seen("counter_halls", "counter_id", c2)).toEqual([]);
    expect(await seen("user_counters", "counter_id", c2)).toEqual([]);
    expect(await seen("user_halls", "hall_id", [a2.hall])).toEqual([]);
    expect(await seen("display_counters", "display_id", [a2.display])).toEqual([]);
    expect(await seen("pipeline_versions", "pipeline_id", [a2.pipeline])).toEqual([]);
    expect(await seen("pipeline_entry_counters", "pipeline_id", [a2.pipeline])).toEqual([]);
    expect(await seen("pipeline_stages", "counter_id", c2)).toEqual([]);
    expect(await seen("provider_locations", "provider_id", [a2.provider])).toEqual([]);
    expect(await seen("providers", "id", [a2.provider])).toEqual([]);
    expect(await seen("users", "id", [manager2, a2.provUser])).toEqual([]);
    expect(await seen("user_locations", "user_id", [manager2, a2.provUser])).toEqual([]);
    // Their own branch is all there, with the people who work everywhere.
    expect((await tableRows(manager, `select id from public.users where id = any($1)`, [[desk, a1.provUser, org.adminId, manager]])).length).toBe(4);
    expect((await tableRows(manager, `select id from public.providers`)).length).toBe(2);
    expect((await tableRows(manager, `select counter_id from public.user_counters where counter_id = $1`, [a1.touch])).length).toBe(1);
    // Someone who works in every branch reads every branch.
    expect((await tableRows(org.adminId, `select id from public.users where id = any($1)`, [[manager2, desk]])).length).toBe(2);
  });

  it("a visitor of another branch is found by the exact mobile number, and by nothing else", async () => {
    const find = async (u: string, q: string) => (await run<{ contact_id: string }[]>(u, "register_search", [q])).map((r) => r.contact_id);
    expect(await find(desk, "")).toContain(a1.contact);
    expect(await find(desk, "")).not.toContain(a2.contact);
    expect(await find(desk, "Visitor of A2")).toEqual([]);
    expect(await find(desk, a2.phone.slice(-6))).toEqual([]);
    expect(await find(desk, a2.phone)).toEqual([a2.contact]);
    expect(await find(desk, a2.phone.slice(3))).toEqual([a2.contact]);
    expect(await find(desk, `${a2.phone.slice(3, 8)} ${a2.phone.slice(8)}`)).toEqual([a2.contact]);
    // Whoever works in every branch browses every branch.
    expect(await find(org.adminId, "Visitor of A2")).toEqual([a2.contact]);
  });

  it("the card of a visitor of another branch opens only with that number, and is not changed from here", async () => {
    expect(await errorOf(run(manager, "register_contact", [a2.contact]))).toBe("not_found");
    expect(await errorOf(run(manager, "register_contact", [a2.contact, a1.phone]))).toBe("not_found");
    const card = await run<{ persons: { name: string }[]; can_change: boolean }>(manager, "register_contact", [a2.contact, a2.phone]);
    expect(card.persons[0]!.name).toBe(a2.name);
    expect(card.can_change).toBe(false);
    expect((await run<{ can_change: boolean }>(manager, "register_contact", [a1.contact])).can_change).toBe(true);
    // Booking the visitor takes the number too, not only an id.
    const visit = (p: Row) => errorOf(run(desk, "walk_in", [cid(), { shift_id: a1.shift, person_id: a2.person, override_reason: "Test", ...p }]));
    expect(await visit({})).toBe("invalid_person");
    expect(await visit({ phone: a1.phone })).toBe("invalid_person");
    expect(await visit({ phone: a2.phone })).toBe("no error");
    const mgr = await person("Register keeper", ["contacts.view", "contacts.manage"], [a1.location]);
    expect(await errorOf(run(mgr, "rename_person", [cid(), a2.person, "Changed"]))).toBe("not_found");
    expect(await errorOf(run(mgr, "rename_person", [cid(), a1.person, a1.name]))).toBe("no error");
    expect(await errorOf(run(mgr, "merge_persons", [cid(), a2.person, a2.person]))).toBe("not_found");
  });
});

// ---------------------------------------------------------------- inside one branch

describe("counters and waiting areas of one branch", () => {
  const FORBIDDEN = /^(not_your_counter|not_your_hall|forbidden)$/;

  it("touchpoint staff open and tap only the stop they were given", async () => {
    expect(await errorOf(run(tpUser, "touchpoint_view", [a1.touch]))).toBe("no error");
    expect(await errorOf(run(tpUser, "tap", [cid(), a1.touch, a1.visit]))).toBe("no error");
    expect(await errorOf(run(tpUser, "touchpoint_view", [a1.touch2]))).toBe("not_your_counter");
    expect(await errorOf(run(tpUser, "tap", [cid(), a1.touch2, a1.visit]))).toBe("not_your_counter");
    expect(await errorOf(run(org.adminId, "tap", [cid(), a1.touch2, a1.visit]))).toBe("no error");
  });

  it("a provider opens only their own counter", async () => {
    expect(await errorOf(run(a1.provUser, "counter_view", [a1.service]))).toBe("no error");
    expect(await errorOf(run(a1.provUser, "counter_view", [a1.service2]))).toBe("not_your_counter");
    expect((await run<{ id: string }[]>(org.adminId, "my_workspaces", [a1.location])).map((w) => w.id)).toContain(a1.service2);
    const mine = (await tableRows(a1.provUser, `select id from public.my_counters($1)`, [a1.location])).map((r) => r.id as string);
    expect(mine).toContain(a1.service);
    expect(mine).not.toContain(a1.service2);
    // The queue operator of the waiting area sees the counters that call from it.
    expect(await errorOf(run(operator, "counter_view", [a1.service]))).toBe("no error");
    expect(await errorOf(run(operator, "counter_view", [a1.service2]))).toBe("not_your_counter");
  });

  it("a counter's screen needs the right that screen is for", async () => {
    expect(await errorOf(run(viewer, "counter_view", [a1.service]))).toMatch(FORBIDDEN);
    expect(await errorOf(run(viewer, "pipeline_view", [a1.entry]))).toBe("forbidden");
    expect(await errorOf(run(viewer, "touchpoint_view", [a1.touch]))).toMatch(FORBIDDEN);
    expect(await errorOf(run(viewer, "overrun_check", [a1.shift]))).toBe("forbidden");
  });

  it("a queue operator calls, moves and answers only in the waiting areas they were given", async () => {
    expect(await errorOf(run(operator, "hall_desk_view", [a1.hall]))).toBe("no error");
    expect(await errorOf(run(operator, "hall_desk_view", [a1.hall2]))).toBe("not_your_hall");
    expect(await errorOf(run(operator, "call_next", [cid(), a1.service]))).toBe("no error");
    expect(await errorOf(run(operator, "call_next", [cid(), a1.service2]))).toBe("forbidden");
    // A visitor of their own area may be passed on to any provider of the branch; one of another area is not theirs to move.
    expect(await errorOf(run(operator, "transfer", [cid(), a1.waiting, a1.shift2]))).toBe("no error");
    const far = await call<{ queue_entry_id: string }>(org.adminId, "walk_in", [cid(), { shift_id: a1.shift2, phone: newPhone(), name: "Far visitor", source_counter_id: a1.front, override_reason: "Test" }]);
    expect(await errorOf(run(operator, "transfer", [cid(), far.queue_entry_id, a1.shift]))).toBe("not_your_hall");
    expect(await errorOf(run(operator, "transfer_guard", [far.queue_entry_id, a1.shift]))).toBe("not_your_hall");
    const answer = (p: Row) => errorOf(run(operator, "answer_prompt", [cid(), a1.location, { prompt: "wait_gap", answer: "shown", ...p }]));
    expect(await answer({ hall_id: a1.hall })).toBe("no error");
    expect(await answer({ hall_id: a1.hall2 })).toBe("not_your_hall");
    expect(await answer({ counter_id: a1.service2 })).toBe("not_your_counter");
    expect(await errorOf(run(viewer, "answer_prompt", [cid(), a1.location, { prompt: "wait_gap", answer: "shown" }]))).toBe("forbidden");
  });

  it("a visitor who comes back is put in line only from your own counter or into your own waiting area", async () => {
    const back = (u: string, from: string, to: string) => errorOf(run(u, "mark_returning", [cid(), a1.visit, from, to]));
    expect(await back(operator, a1.touch, a1.shift)).toBe("no error");
    expect(await back(operator, a1.touch, a1.shift2)).toBe("not_your_hall");
    expect(await back(manager, a1.touch, a1.shift2)).toBe("no error");
  });

  it("the front desk that runs a waiting area works in it, wherever else its people were put", async () => {
    await call(org.adminId, "set_counter_halls", [cid(), a1.front, [a1.hall2]]);
    try {
      expect(await errorOf(run(operator, "hall_desk_view", [a1.hall2]))).toBe("no error");
      expect(await errorOf(run(operator, "call_next", [cid(), a1.service2]))).toBe("no error");
      // Someone else's front desk does not lend its waiting areas.
      await call(org.adminId, "set_user_assignments", [cid(), desk, a1.location, [a1.front], []]);
      expect(await errorOf(run(operator, "hall_desk_view", [a1.hall2]))).toBe("not_your_hall");
    } finally {
      await call(org.adminId, "set_user_assignments", [cid(), desk, a1.location, [], []]);
      await call(org.adminId, "set_counter_halls", [cid(), a1.front, []]);
    }
  });

  it("a multi-stage job is moved on only at a counter that works on it", async () => {
    const two = (await call<{ order_id: string }>(org.adminId, "create_order", [cid(), a1.pipeline2, a1.visit, a1.entry])).order_id;
    expect(await errorOf(run(stageUser, "advance_order", [cid(), a1.order, a1.stage]))).toBe("no error");
    expect(await errorOf(run(stageUser, "advance_order", [cid(), a1.order, a1.stage2]))).toBe("not_your_counter");
    expect(await errorOf(run(stageUser, "advance_order", [cid(), two, a1.stage]))).toBe("not_your_counter");
    expect(await errorOf(run(stageUser, "advance_order", [cid(), two]))).toBe("not_your_counter");
    expect(await errorOf(run(stageUser, "advance_order", [cid(), a1.order]))).toBe("no error");
    expect(await errorOf(run(stageUser, "print_slip", [a1.order]))).toBe("no error");
    expect(await errorOf(run(stageUser, "print_slip", [two]))).toBe("not_your_counter");
    expect(await errorOf(run(stageUser, "pipeline_view", [a1.stage2]))).toBe("not_your_counter");
    // Another company's and another branch's counter are not taken as "the counter I am at".
    for (const c of [b.stage, a2.stage]) {
      expect(await errorOf(run(org.adminId, "advance_order", [cid(), a1.order, c]))).toBe("invalid_counter");
      expect(await errorOf(run(org.adminId, "collect_order", [cid(), a1.order, c]))).toBe("invalid_counter");
      expect(await errorOf(run(org.adminId, "checkout", [cid(), a1.visit, c]))).toBe("invalid_counter");
    }
    await call(org.adminId, "set_user_assignments", [cid(), stageUser, a1.location, [a1.stage, a1.entry], []]);
    expect(await errorOf(run(entryUser, "create_order", [cid(), a1.pipeline, a1.visit, a1.entry]))).toBe("not_your_counter");
    expect(await errorOf(run(entryUser, "issue_otc_token", [cid(), a1.pipeline, a1.entry, { phone: newPhone(), name: "Someone" }]))).toBe("not_your_counter");
    await call(org.adminId, "set_user_assignments", [cid(), stageUser, a1.location, [a1.stage], []]);
    expect(await errorOf(run(entryUser, "create_order", [cid(), a1.pipeline, a1.visit, a1.entry]))).toBe("no error");
  });

  it("a visit is not written down under a desk the person is not at", async () => {
    await call(org.adminId, "set_user_assignments", [cid(), manager, a1.location, [a1.front], []]);
    try {
      const v = await asCommit(desk, async (c) => (await c.query(`select public.walk_in($1, $2) r`, [cid(), { shift_id: a1.shift, phone: newPhone(), name: "Desk check", source_counter_id: a1.front, override_reason: "Test" }])).rows[0].r as { visit_id: string });
      expect((await sql(`select source_counter_id s from public.visits where id = $1`, [v.visit_id]))[0]!.s).toBeNull();
      expect(await errorOf(run(desk, "front_desk_view", [a1.location, a1.front]))).toBe("not_your_counter");
      expect(await errorOf(run(desk, "front_desk_view", [a1.location, null]))).toBe("no error");
    } finally {
      await call(org.adminId, "set_user_assignments", [cid(), manager, a1.location, [], []]);
    }
  });
});

// ---------------------------------------------------------------- full numbers and names

describe("full mobile numbers and names", () => {
  let listed: string;
  beforeAll(async () => {
    const s = await make(org.adminId, "save_shift", [cid(), a1.location, null, {
      date: (await sql(`select (private.business_date($1) + 1)::text d`, [a1.location]))[0]!.d, start: "10:00", end: "12:00", counter_id: a1.service, provider_id: a1.provider }]);
    const at = (await sql(`select starts_at::text t from public.shifts where id = $1`, [s]))[0]!.t;
    listed = newPhone();
    await call(org.adminId, "book", [cid(), { phone: listed, name: "Called Person", shift_id: s, bracket_start: at }]);
    await call(org.adminId, "cancel_shift", [cid(), s, "Test reason"]);
  });

  it("the whole number leaves the database only with the right to see it", async () => {
    const digits = (p: string) => p.slice(1);
    const plain = await person("Desk with names", ["bookings.view", "bookings.create", "visits.view", "visits.create", "visits.walk_in", "contacts.view"], [a1.location]);
    for (const u of [plain, deskMasked]) {
      const out = JSON.stringify([
        await run(u, "token_view", [a1.visit]), await run(u, "call_list", [a1.location]), await run(u, "front_desk_view", [a1.location, null]),
        await run(u, "front_desk_lists", [a1.location]), await run(u, "find_visits", [a1.location, "1"]), await run(u, "search_bookings", [a1.location, "Called"]),
        await run(u, "print_token", [a1.visit]), await run(u, "desk_contact_lookup", [a1.location, a1.phone]),
      ]);
      expect(out).not.toContain(digits(a1.phone));
      expect(out).not.toContain(digits(listed));
    }
    expect(JSON.stringify(await run(desk, "token_view", [a1.visit]))).toContain(digits(a1.phone));
    expect(JSON.stringify(await run(desk, "call_list", [a1.location]))).toContain(digits(listed));
  });

  it("nor is it guessed digit by digit", async () => {
    const plain = await person("Names only", ["visits.view", "contacts.view"], [a1.location]);
    const hits = async (q: string) => [(await run<unknown[]>(plain, "register_search", [q])).length, (await run<unknown[]>(plain, "find_visits", [a1.location, q])).length];
    expect(await hits(a1.phone.slice(-4))).toEqual([1, 1]);
    expect(await hits(a1.phone.slice(-7))).toEqual([0, 0]);
    expect(await hits(a1.phone)).toEqual([1, 1]);
  });

  it("a name is shown only with the right to see visitors", async () => {
    const out = JSON.stringify([
      await run(deskMasked, "call_list", [a1.location]), await run(deskMasked, "token_view", [a1.visit]), await run(deskMasked, "front_desk_view", [a1.location, null]),
      await run(deskMasked, "front_desk_lists", [a1.location]), await run(deskMasked, "find_visits", [a1.location, "1"]),
      await run(deskMasked, "search_bookings", [a1.location, await sql(`select reference r from public.bookings where id = $1`, [a1.booking]).then((r) => r[0]!.r)]),
      await run(deskMasked, "desk_contact_lookup", [a1.location, a1.phone]),
    ]);
    for (const n of [a1.name, "Called Person", "Booked of A1"]) expect(out).not.toContain(n);
  });
});
