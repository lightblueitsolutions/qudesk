/** Calling and the hall (08 phase 5 checks). */
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, signedIn, type Org } from "./helpers";

let org: Org;
let other: Org;
let desk: string;
let manager: string;
let provUser: string;
let deskCounter: string;
let c1: string;
let c2: string;
let tp: string;
let leena: string;
let arjun: string;
let shiftL: string;
let shiftA: string;
let queueL: string;
let queueA: string;
let hallId: string;
let today: string;

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};

function noonZone(): { zone: string; offset: number } {
  const offset = Math.max(-11, Math.min(12, 12 - new Date().getUTCHours()));
  return { zone: offset === 0 ? "Etc/GMT" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`, offset };
}
const local = (offset: number, deltaMin: number) => {
  const d = new Date(Date.now() + offset * 3600_000 + deltaMin * 60_000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};

type Token = { visit_id: string; token_number: number; queue_entry_id: string };
let phoneN = 7000;
const walkIn = (shift: string, name = "Visitor") =>
  call<Token>(desk, "walk_in", [cid(), { phone: `+91980000${phoneN++}`, name, shift_id: shift, source_counter_id: deskCounter, override_reason: "Test" }]);

const entry = async (id: string) =>
  (await (await db()).query(`select state, recall_count, moveback_cycles, label, sort_key, called_by_counter_id, closed_at from public.queue_entries where id = $1`, [id])).rows[0];
const waitingOrder = async (queue: string) =>
  (await (await db()).query(`select id from public.queue_entries where queue_id = $1 and closed_at is null and state in ('waiting', 'moved_back') order by sort_key`, [queue])).rows.map((r) => r.id as string);
const current = async (counter: string) =>
  (await (await db()).query(`select id from public.queue_entries where called_by_counter_id = $1 and closed_at is null and state in ('called', 'in_service')`, [counter])).rows.map((r) => r.id as string);
/** Clears a queue so each test starts from an empty line: serves whatever is called and drains the rest. */
async function drain(counter: string, queue: string) {
  for (let i = 0; i < 50; i++) {
    const w = await waitingOrder(queue);
    const cur = await current(counter);
    if (!w.length && !cur.length) return;
    await call(manager, "call_next", [cid(), counter]);
  }
}

beforeAll(async () => {
  org = await makeOrg("calling");
  other = await makeOrg("callother");
  const { zone, offset } = noonZone();
  await (await db()).query(`update public.locations set time_zone = $2, day_start_hour = 0, token_start = 1 where id = $1`, [org.locationId, zone]);
  today = (await (await db()).query(`select private.business_date($1)::text d`, [org.locationId])).rows[0].d;
  desk = await makeUser(org, "front_desk");
  manager = await makeUser(org, "branch_manager");
  provUser = await makeUser(org, "provider");
  deskCounter = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Reception", type: "front_desk" }])).id;
  c1 = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 1", type: "service", user_ids: [provUser] }])).id;
  c2 = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 2", type: "service" }])).id;
  tp = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Kit issue", type: "touchpoint" }])).id;
  leena = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Leena", target_minutes: 13, location_ids: [org.locationId] }])).id;
  arjun = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Arjun", target_minutes: 10, location_ids: [org.locationId] }])).id;
  shiftL = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null,
    { date: today, start: local(offset, -60), end: local(offset, 240), counter_id: c1, provider_id: leena, walkin_cap: "200", walkin_block: "soft" }])).id;
  shiftA = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null,
    { date: today, start: local(offset, -60), end: local(offset, 240), counter_id: c2, provider_id: arjun, walkin_cap: "200", walkin_block: "soft" }])).id;
  const s = await (await db()).query(`select id, queue_id, hall_id from public.shifts where id = any($1) order by (id = $2) desc`, [[shiftL, shiftA], shiftL]);
  queueL = s.rows[0].queue_id;
  queueA = s.rows[1].queue_id;
  hallId = s.rows[0].hall_id;
});
afterAll(closeDb);

describe("call next and the grace window", () => {
  it("calls the first waiting token; the provider assigned to the counter may call", async () => {
    const a = await walkIn(shiftL);
    const b = await walkIn(shiftL);
    const r = await call<{ called: string }>(provUser, "call_next", [cid(), c1]);
    expect(r.called).toBe(a.queue_entry_id);
    expect((await entry(a.queue_entry_id)).state).toBe("called");
    const view = await call<{ current: { state: string; id: string }; waiting: { id: string }[] }>(provUser, "counter_view", [c1]);
    expect(view.current.id).toBe(a.queue_entry_id);
    expect(view.current.state).toBe("called");
    expect(view.waiting.map((w) => w.id)).toEqual([b.queue_entry_id]);
    await drain(c1, queueL);
  });

  it("a called token older than 3 minutes reads as in service", async () => {
    const a = await walkIn(shiftL);
    await call(manager, "call_next", [cid(), c1]);
    await (await db()).query(`update public.queue_entries set last_called_at = now() - interval '4 minutes' where id = $1`, [a.queue_entry_id]);
    const view = await call<{ current: { state: string } }>(manager, "counter_view", [c1]);
    expect(view.current.state).toBe("in_service");
    await drain(c1, queueL);
  });

  it("someone not on the counter, or from another organisation, cannot call", async () => {
    const stranger = await makeUser(org, "provider");
    expect(await errorOf(call(stranger, "call_next", [cid(), c1]))).toBe("forbidden");
    expect(await errorOf(call(other.adminId, "call_next", [cid(), c1]))).toMatch(/invalid_counter|not_found|forbidden/);
  });
});

describe("recalls, move back and missed", () => {
  it("call again up to the limit; then move back lands the token 3 places back and calls the next", async () => {
    const [x, t2, t3, t4, t5] = [await walkIn(shiftL), await walkIn(shiftL), await walkIn(shiftL), await walkIn(shiftL), await walkIn(shiftL)];
    await call(provUser, "call_next", [cid(), c1]);
    expect(await errorOf(call(provUser, "move_back_and_call_next", [cid(), c1]))).toBe("recalls_not_done");
    for (let i = 1; i <= 3; i++) expect((await call<{ recall: number }>(provUser, "call_again", [cid(), c1])).recall).toBe(i);
    expect(await errorOf(call(provUser, "call_again", [cid(), c1]))).toBe("recall_limit_reached");
    const r = await call<{ missed: boolean; called: string }>(provUser, "move_back_and_call_next", [cid(), c1]);
    expect(r.missed).toBe(false);
    expect(r.called).toBe(t2.queue_entry_id);
    expect(await waitingOrder(queueL)).toEqual([t3.queue_entry_id, t4.queue_entry_id, x.queue_entry_id, t5.queue_entry_id]);
    const e = await entry(x.queue_entry_id);
    expect(e.state).toBe("moved_back");
    expect(e.recall_count).toBe(0);
    expect(e.moveback_cycles).toBe(1);

    // Second cycle: called again in turn, recalled 3 times, then it goes to Missed.
    await call(provUser, "call_next", [cid(), c1]); // t3
    await call(provUser, "call_next", [cid(), c1]); // t4
    expect((await call<{ called: string }>(provUser, "call_next", [cid(), c1])).called).toBe(x.queue_entry_id);
    for (let i = 0; i < 3; i++) await call(provUser, "call_again", [cid(), c1]);
    const m = await call<{ missed: boolean; called: string }>(provUser, "move_back_and_call_next", [cid(), c1]);
    expect(m.missed).toBe(true);
    expect(m.called).toBe(t5.queue_entry_id);
    expect((await entry(x.queue_entry_id)).state).toBe("missed");
    const view = await call<{ missed: { id: string }[] }>(manager, "counter_view", [c1]);
    expect(view.missed.map((v) => v.id)).toEqual([x.queue_entry_id]);

    // Only an operator calls from the Missed list.
    expect(await errorOf(call(provUser, "call_token", [cid(), c1, x.queue_entry_id]))).toBe("forbidden");
    await call(manager, "call_token", [cid(), c1, x.queue_entry_id]);
    expect((await entry(x.queue_entry_id)).state).toBe("called");
    await drain(c1, queueL);
  });

  it("calling out of order needs the permission and is logged", async () => {
    const a = await walkIn(shiftL);
    const b = await walkIn(shiftL);
    expect(await errorOf(call(provUser, "call_token", [cid(), c1, b.queue_entry_id]))).toBe("forbidden");
    await call(manager, "call_token", [cid(), c1, b.queue_entry_id]);
    const ev = await (await db()).query(`select data ->> 'skipped_head' h from public.events where kind = 'call.out_of_order' and queue_entry_id = $1`, [b.queue_entry_id]);
    expect(ev.rows[0].h).toBe(a.queue_entry_id);
    await drain(c1, queueL);
    expect(await errorOf(call(manager, "call_token", [cid(), c1, b.queue_entry_id]))).toBe("needs_returning");
  });
});

describe("concurrency", () => {
  it("two presses of Call Next at the same instant never call the same token", async () => {
    const [t0, t1] = [await walkIn(shiftL), await walkIn(shiftL), await walkIn(shiftL)];
    const open = async (sub: string) => {
      const c = new Client({ connectionString: process.env.QD_TEST_DATABASE_URL ?? "postgres://postgres@localhost:54329/qudesk_test" });
      await c.connect();
      const claims = await signedIn(sub);
      await c.query("begin");
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
      await c.query("set local role authenticated");
      return c;
    };
    const [p, q] = [await open(manager), await open(provUser)];
    const [r1, r2] = await Promise.all([
      p.query(`select public.call_next($1, $2) r`, [cid(), c1]).then(async (r) => { await p.query("commit"); return r.rows[0].r; }),
      q.query(`select public.call_next($1, $2) r`, [cid(), c1]).then(async (r) => { await q.query("commit"); return r.rows[0].r; }),
    ]);
    await p.end();
    await q.end();
    expect(r1.called).not.toBe(r2.called);
    expect([r1.called, r2.called].sort()).toEqual([t0.queue_entry_id, t1.queue_entry_id].sort());
    expect((await entry(t0.queue_entry_id)).state).toBe("served");
    await drain(c1, queueL);
  });
});

describe("direct tokens and returning", () => {
  it("a direct token is a D-series token, straight in service at the counter", async () => {
    const d = await call<{ visit_id: string; token: string }>(provUser, "direct_token", [cid(), c1, null]);
    expect(d.token).toMatch(/^D-001$/);
    const q = await (await db()).query(`select state, label, called_by_counter_id from public.queue_entries where visit_id = $1`, [d.visit_id]);
    expect(q.rows[0]).toEqual({ state: "in_service", label: "direct", called_by_counter_id: c1 });
    await drain(c1, queueL);
  });

  it("a served token marked returning lands 2 places after the head, labelled", async () => {
    const a = await walkIn(shiftL);
    await call(manager, "call_next", [cid(), c1]);
    const [, w1, w2] = [await walkIn(shiftL), await walkIn(shiftL), await walkIn(shiftL)];
    await call(manager, "call_next", [cid(), c1]); // serves a, calls w[0]
    expect(await errorOf(call(manager, "mark_returning", [cid(), a.visit_id, c1, null]))).toBe("invalid_counter");
    const r = await call<{ queue_entry_id: string }>(manager, "mark_returning", [cid(), a.visit_id, tp, null]);
    expect(await waitingOrder(queueL)).toEqual([w1.queue_entry_id, w2.queue_entry_id, r.queue_entry_id]);
    expect((await entry(r.queue_entry_id)).label).toBe("returning");
    expect(await errorOf(call(manager, "mark_returning", [cid(), a.visit_id, tp, null]))).toBe("already_in_queue");
    await drain(c1, queueL);
  });
});

describe("transfers and the last-visit guard", () => {
  it("a transferred token keeps its number, lands by its original check-in time and is labelled", async () => {
    const early = await walkIn(shiftL, "Early");
    const later = await walkIn(shiftA);
    const t = await call<{ queue_entry_id: string }>(manager, "transfer", [cid(), early.queue_entry_id, shiftA, {}]);
    expect(await waitingOrder(queueA)).toEqual([t.queue_entry_id, later.queue_entry_id]);
    const n = await (await db()).query(`select v.token_number, q.label from public.queue_entries q join public.visits v on v.id = q.visit_id where q.id = $1`, [t.queue_entry_id]);
    expect(n.rows[0]).toEqual({ token_number: early.token_number, label: "transferred" });
    expect((await entry(early.queue_entry_id)).state).toBe("transferred_out");
    expect(await errorOf(call(manager, "transfer", [cid(), t.queue_entry_id, shiftA, {}]))).toBe("same_queue");
    expect(await errorOf(call(provUser, "transfer", [cid(), t.queue_entry_id, shiftL, {}]))).toBe("forbidden");
    await drain(c2, queueA);
  });

  it("the guard fires for a visitor this provider served recently, and the override is logged", async () => {
    const phone = "+919811100001";
    const first = await call<Token>(desk, "walk_in", [cid(), { phone, name: "Regular", shift_id: shiftL, source_counter_id: deskCounter, override_reason: "Test" }]);
    await drain(c1, queueL);
    expect((await entry(first.queue_entry_id)).state).toBe("served");
    await (await db()).query(`update public.visits set status = 'closed' where id = $1`, [first.visit_id]);
    const person = (await (await db()).query(`select person_id from public.visits where id = $1`, [first.visit_id])).rows[0].person_id;
    const again = await call<Token>(desk, "walk_in", [cid(), { person_id: person, shift_id: shiftL, source_counter_id: deskCounter, override_reason: "Test" }]);
    const g = await call<{ fires: boolean; rules: { rule: string }[] }>(manager, "transfer_guard", [again.queue_entry_id, shiftA]);
    expect(g.fires).toBe(true);
    expect(g.rules.map((r) => r.rule)).toContain("continuation");
    expect(await errorOf(call(manager, "transfer", [cid(), again.queue_entry_id, shiftA, {}]))).toBe("guard_not_confirmed");
    const t = await call<{ queue_entry_id: string }>(manager, "transfer", [cid(), again.queue_entry_id, shiftA, { guard_override: true }]);
    const ev = await (await db()).query(`select count(*)::int n from public.events where kind = 'guard.override' and queue_entry_id = $1`, [t.queue_entry_id]);
    expect(ev.rows[0].n).toBe(1);
    await drain(c2, queueA);
  });
});

describe("undo and projections", () => {
  it("undo of call next restores both tokens", async () => {
    const a = await walkIn(shiftL);
    const b = await walkIn(shiftL);
    await call(manager, "call_next", [cid(), c1]);
    const group = cid();
    await call(manager, "call_next", [group, c1]);
    expect((await entry(a.queue_entry_id)).state).toBe("served");
    expect((await entry(b.queue_entry_id)).state).toBe("called");
    const ev = (await (await db()).query(`select id from public.events where kind = 'queue.called' and queue_entry_id = $1`, [b.queue_entry_id])).rows[0].id;
    expect(await errorOf(call(provUser, "undo_event", [cid(), ev]))).toBe("not_your_action");
    await call(manager, "undo_event", [cid(), ev]);
    const ea = await entry(a.queue_entry_id);
    expect(ea.state).toBe("called");
    expect(ea.closed_at).toBeNull();
    expect((await entry(b.queue_entry_id)).state).toBe("waiting");
    expect(await current(c1)).toEqual([a.queue_entry_id]);
    await drain(c1, queueL);
  });

  it("an earlier action cannot be undone once a later one touched the same token", async () => {
    const a = await walkIn(shiftL);
    await call(manager, "call_next", [cid(), c1]);
    await call(manager, "call_again", [cid(), c1]);
    const ev = (await (await db()).query(`select id from public.events where kind = 'queue.called' and queue_entry_id = $1`, [a.queue_entry_id])).rows[0].id;
    expect(await errorOf(call(manager, "undo_event", [cid(), ev]))).toBe("cannot_undo");
    await drain(c1, queueL);
  });

  it("rebuilding from events equals the cached queue entries", async () => {
    const c = await db();
    const cols = `state, sort_key::text, recall_count, label, moveback_cycles`;
    const rebuilt = await c.query(`select queue_entry_id id, ${cols} from private.project_queue_entries($1, $2) order by 1`, [org.locationId, today]);
    const cached = await c.query(`select id, ${cols} from public.queue_entries where location_id = $1 order by 1`, [org.locationId]);
    expect(rebuilt.rows.length).toBeGreaterThan(10);
    expect(rebuilt.rows).toEqual(cached.rows);
  });
});

describe("served data, messages and the hall desk", () => {
  it("queue.served carries service seconds, provider and business date", async () => {
    const r = await (await db()).query(
      `select data from public.events where kind = 'queue.served' and entity_id = $1 and not exists (select 1 from public.events x where x.reverses_event_id = events.id) limit 1`, [org.entityId]);
    const d = r.rows[0].data;
    expect(typeof d.service_seconds).toBe("number");
    expect(d.provider_id).toBeTruthy();
    expect(d.business_date).toBe(today);
  });

  it("a provider messages the operators; the hall desk shows it; others are refused", async () => {
    await call(provUser, "message_operators", [cid(), c1, "Need water please"]);
    expect(await errorOf(call(provUser, "message_operators", [cid(), c1, "x".repeat(201)]))).toBe("invalid_message");
    const h = await call<{ messages: { body: string }[]; columns: { provider_name: string }[] }>(manager, "hall_desk_view", [hallId]);
    expect(h.messages.map((m) => m.body)).toContain("Need water please");
    expect(h.columns.map((c) => c.provider_name).sort()).toEqual(["Arjun", "Leena"]);
    expect(await errorOf(call(provUser, "hall_desk_view", [hallId]))).toBe("forbidden");
    expect(await errorOf(call(other.adminId, "hall_desk_view", [hallId]))).toMatch(/not_found|forbidden/);
    const rows = await as(other.adminId, (c) => c.query(`select count(*)::int n from public.provider_messages`));
    expect(rows.rows[0].n).toBe(0);
  });

  it("realtime topics cover only the user's own locations", async () => {
    // Realtime runs the channel policy as the signed-in user, so they must be able to call it.
    const mine = await as(manager, (c) => c.query(`select private.my_realtime_topics() t`));
    expect(mine.rows[0].t).toContain(`counter:${c1}`);
    expect(mine.rows[0].t).toContain(`location:${org.locationId}:frontdesk`);
    const theirs = (await (await db()).query(
      `select set_config('request.jwt.claims', $1, false), private.my_realtime_topics() t`, [JSON.stringify(await signedIn(other.adminId))])).rows[0].t as string[];
    expect(theirs).not.toContain(`counter:${c1}`);
    await (await db()).query(`select set_config('request.jwt.claims', '', false)`);
  });

  it("the menu lists the provider's own counter and the operator's hall desks", async () => {
    type W = { kind: string; id: string; count: number }[];
    const mine = await call<W>(provUser, "my_workspaces", [org.locationId]);
    expect(mine.map((w) => w.id)).toContain(c1);
    expect(mine.some((w) => w.kind === "hall")).toBe(false);
    const ops = await call<W>(manager, "my_workspaces", [org.locationId]);
    expect(ops.filter((w) => w.kind === "hall").map((w) => w.id)).toContain(hallId);
    expect(ops.map((w) => w.id)).toEqual(expect.arrayContaining([deskCounter, c1, c2, tp]));
    expect(await errorOf(call(other.adminId, "my_workspaces", [org.locationId]))).toMatch(/forbidden/);
  });

  it("prompts are logged per counter or hall so they re-show only after 15 minutes", async () => {
    await call(manager, "answer_prompt", [cid(), org.locationId, { prompt: "pressure", answer: "shown", counter_id: c1 }]);
    await call(manager, "answer_prompt", [cid(), org.locationId, { prompt: "wait_gap", answer: "shown", hall_id: hallId, offered: { offer: 5 } }]);
    expect(await errorOf(call(manager, "answer_prompt", [cid(), org.locationId, { prompt: "other", answer: "shown" }]))).toBe("invalid_value");
    const v = await call<{ last_pressure_at: string | null; stats: { median_30: number | null } }>(provUser, "counter_view", [c1]);
    expect(v.last_pressure_at).not.toBeNull();
    const h = await call<{ last_prompt_at: Record<string, string> }>(manager, "hall_desk_view", [hallId]);
    expect(h.last_prompt_at.wait_gap).toBeTruthy();
  });
});
