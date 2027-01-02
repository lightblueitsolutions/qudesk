/** When a visitor counts as served, who gets the credit, and what a button may do once the queue moved on (D-0300 to D-0303). */
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, cid, closeDb, errorOf, makeUser, signedIn } from "./helpers";
import { call, one, openBranch, rows, type OpenBranch } from "./open-branch";

let b: OpenBranch;
let shift: string;
beforeAll(async () => {
  b = await openBranch("finish");
  shift = await b.shift(b.c1, b.leena, -60, 240);
  await b.shift(b.c2, b.arjun, -60, 240);
});
afterAll(closeDb);

/** Everybody still in the queue leaves, so each test starts with an empty line. */
beforeEach(async () => {
  for (const v of await rows<{ id: string }>(`select id from public.visits where location_id = $1 and status = 'open'`, [b.org.locationId])) {
    await call(b.desk, "checkout", [cid(), v.id, null]);
  }
});

const callNext = (seen: unknown = null, counter = b.c1) => call<{ called: string | null; event_id: string | null }>(b.manager, "call_next", [cid(), counter, seen]);
const served = (entryId: string) => rows<{ secs: number; low: boolean; provider: string; counter_id: string }>(
  `select (data ->> 'service_seconds')::int secs, (data ->> 'low_confidence')::boolean low, data ->> 'provider_id' provider, counter_id
   from public.events e where kind = 'queue.served' and queue_entry_id = $1 and not exists (select 1 from public.events r where r.reverses_event_id = e.id)`, [entryId]);

describe("Finish", () => {
  it("serves the last visitor of the queue without calling anyone, and lost visits do not rise", async () => {
    const lost = await b.facts("lost");
    const t = await b.walkIn(shift);
    await callNext();
    await b.calledAgo(t.queue_entry_id, 12);
    const r = await call<{ served: string }>(b.manager, "finish_visitor", [cid(), b.c1, { current: t.queue_entry_id }]);
    expect(r.served).toBe(t.queue_entry_id);
    expect((await b.entry(t.queue_entry_id)).state).toBe("served");
    expect((await served(t.queue_entry_id))[0]).toMatchObject({ secs: 720, low: false, provider: b.leena, counter_id: b.c1 });
    await call(b.desk, "checkout", [cid(), t.visit_id, null]);
    expect(await b.visit(t.visit_id)).toMatchObject({ status: "closed", outcome: "complete" });
    expect(await b.facts("lost")).toBe(lost);
  });

  it("leaves those who wait where they are, and undo brings the visitor back to the counter", async () => {
    const [a, w] = [await b.walkIn(shift), await b.walkIn(shift)];
    await callNext();
    const r = await call<{ event_id: string }>(b.manager, "finish_visitor", [cid(), b.c1, null]);
    expect((await b.entry(w.queue_entry_id)).state).toBe("waiting");
    await call(b.manager, "undo_event", [cid(), r.event_id]);
    expect((await b.entry(a.queue_entry_id)).state).toBe("called");
  });

  it("is refused with nobody at the counter, and to those who may not call there", async () => {
    expect(await errorOf(call(b.manager, "finish_visitor", [cid(), b.c1, null]))).toBe("nothing_called");
    await b.walkIn(shift);
    await callNext();
    const stranger = await makeUser(b.org, "touchpoint");
    expect(await errorOf(call(stranger, "finish_visitor", [cid(), b.c1, null]))).toBe("forbidden");
  });
});

describe("checkout while the visitor is still at a counter", () => {
  it("more than 3 minutes after the call the visitor was served; the length is a guess and stays out of the averages", async () => {
    const [lost, seen] = [await b.facts("lost"), await b.facts("served_visit")];
    const t = await b.walkIn(shift);
    await callNext();
    await b.calledAgo(t.queue_entry_id, 4);
    await call(b.desk, "checkout", [cid(), t.visit_id, null]);
    expect((await b.entry(t.queue_entry_id)).state).toBe("served");
    expect(await b.visit(t.visit_id)).toMatchObject({ outcome: "complete" });
    expect((await served(t.queue_entry_id))[0]).toMatchObject({ low: true, provider: b.leena, counter_id: b.c1 });
    expect(await b.facts("lost")).toBe(lost);
    expect(await b.facts("served_visit")).toBe(seen + 1);
  });

  it("within the 3 minutes, or never called, the visitor left", async () => {
    const lost = await b.facts("lost");
    const [t, w] = [await b.walkIn(shift), await b.walkIn(shift)];
    await callNext();
    for (const x of [t, w]) {
      await call(b.desk, "checkout", [cid(), x.visit_id, null]);
      expect((await b.entry(x.queue_entry_id)).state).toBe("left");
      expect(await b.visit(x.visit_id)).toMatchObject({ outcome: "incomplete" });
    }
    expect(await b.facts("lost")).toBe(lost + 2);
  });

  it("a direct token was with the provider from the start", async () => {
    const d = await call<{ visit_id: string; queue_entry_id: string }>(b.manager, "direct_token", [cid(), b.c1, null, null]);
    await call(b.desk, "checkout", [cid(), d.visit_id, null]);
    expect((await b.entry(d.queue_entry_id)).state).toBe("served");
    expect(await b.visit(d.visit_id)).toMatchObject({ outcome: "complete" });
  });

  it("a correction of the checkout puts the visitor back at the counter", async () => {
    const t = await b.walkIn(shift);
    await callNext();
    await b.calledAgo(t.queue_entry_id, 5);
    const r = await call<{ event_id: string }>(b.desk, "checkout", [cid(), t.visit_id, null]);
    await call(b.manager, "correct_event", [cid(), r.event_id, "Still here"]);
    expect(await b.entry(t.queue_entry_id)).toMatchObject({ state: "called", closed_at: null });
    expect(await served(t.queue_entry_id)).toEqual([]);
    expect((await b.visit(t.visit_id)).status).toBe("open");
  });
});

describe("a visit closed for inactivity", () => {
  /** Makes everything recorded about the visits look 5 hours old. */
  const age = async (visits: string[]) => {
    await rows(`alter table public.events disable trigger user`);
    await rows(`update public.events set occurred_at = occurred_at - interval '5 hours' where visit_id = any($1)`, [visits]);
    await rows(`alter table public.events enable trigger user`);
  };
  it("is complete only when someone served the visitor", async () => {
    const [never, seen] = [await b.walkIn(shift), await b.walkIn(shift)];
    // Never served: they left the queue, then stopped at a touchpoint and went away.
    await rows(`update public.queue_entries set state = 'missed' where id = $1`, [never.queue_entry_id]);
    await callNext();
    await call(b.manager, "finish_visitor", [cid(), b.c1, null]);
    for (const x of [never, seen]) {
      await call(b.org.adminId, "tap", [cid(), b.stop, x.visit_id]);
    }
    await age([never.visit_id, seen.visit_id]);
    await rows(`select private.job_idle_checkout()`);
    expect(await b.visit(never.visit_id)).toMatchObject({ status: "closed", checkout_kind: "idle", outcome: "incomplete" });
    expect(await b.visit(seen.visit_id)).toMatchObject({ status: "closed", checkout_kind: "idle", outcome: "complete" });
  });

  it("a visitor who came only for a job is complete once the job moved past its first step (02 §7.2)", async () => {
    const otc = () => call<{ visit_id: string; order_id: string }>(b.org.adminId, "issue_otc_token", [cid(), b.pipeline, b.jobs, { no_mobile: true, name: "Job only" }]);
    const [begun, untouched] = [await otc(), await otc()];
    await call(b.org.adminId, "advance_order", [cid(), begun.order_id, b.jobs]);
    for (const x of [begun, untouched]) await call(b.desk, "checkout", [cid(), x.visit_id, null]);
    expect((await b.visit(begun.visit_id)).outcome).toBe("complete");
    expect((await b.visit(untouched.visit_id)).outcome).toBe("incomplete");
  });
});

describe("credit for an extra stop", () => {
  const creditOf = async (visitId: string) => rows<{ provider_id: string | null }>(
    `select provider_id from private.facts_for_day($1, $2) where fact = 'onward' and ref_id = $3 and provider_id is not null`, [b.org.locationId, b.today, visitId]);
  it("goes to the provider the visitor is with, from the moment of the call", async () => {
    const before = (await creditOf(b.stop)).length;
    const t = await b.walkIn(shift);
    await callNext();
    const r = await call<{ credited_provider_name: string | null }>(b.org.adminId, "tap", [cid(), b.stop, t.visit_id]);
    expect(r.credited_provider_name).toBe("Leena");
    await call(b.manager, "finish_visitor", [cid(), b.c1, null]);
    const after = await creditOf(b.stop);
    expect(after.length).toBe(before + 1);
    expect(new Set(after.map((x) => x.provider_id))).toEqual(new Set([b.leena]));
  });

  it("goes to nobody before the first call", async () => {
    const t = await b.walkIn(shift);
    const r = await call<{ credited_provider_name: string | null }>(b.org.adminId, "tap", [cid(), b.stop, t.visit_id]);
    expect(r.credited_provider_name).toBeNull();
    const before = (await creditOf(b.stop)).length;
    await callNext();
    await call(b.manager, "finish_visitor", [cid(), b.c1, null]);
    expect((await creditOf(b.stop)).length).toBe(before);
  });
});

describe("a button that shows a token the queue has moved past", () => {
  it("two staff press Call next at the same second: one visitor is called, the other press is refused", async () => {
    const [t0, t1] = [await b.walkIn(shift), await b.walkIn(shift)];
    const second = await makeUser(b.org, "branch_manager");
    const press = async (user: string) => {
      const c = new Client({ connectionString: process.env.QD_TEST_DATABASE_URL });
      await c.connect();
      try {
        await c.query("begin");
        await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(await signedIn(user))]);
        await c.query("set local role authenticated");
        const r = await c.query(`select public.call_next($1, $2, $3) r`, [cid(), b.c1, { current: null, next: t0.queue_entry_id }]);
        await c.query("commit");
        return r.rows[0].r.called as string;
      } catch (e) { await c.query("rollback"); return (e as Error).message; } finally { await c.end(); }
    };
    const out = await Promise.all([press(b.manager), press(second)]);
    expect(out.sort()).toEqual([t0.queue_entry_id, "QD:queue_moved_on"].sort());
    expect((await b.entry(t0.queue_entry_id)).state).toBe("called");
    expect((await b.entry(t1.queue_entry_id)).state).toBe("waiting");
    expect(await served(t0.queue_entry_id)).toEqual([]);
  });

  it("every button that acts on the visitor at the counter is refused, and nothing changes", async () => {
    const [t0, t1] = [await b.walkIn(shift), await b.walkIn(shift)];
    await callNext();
    const old = { current: null };
    for (const [fn, args] of [["call_next", []], ["finish_visitor", []], ["call_again", []], ["move_back_and_call_next", []], ["call_token", [t1.queue_entry_id]], ["direct_token", [null]]] as [string, unknown[]][]) {
      expect([fn, await errorOf(call(b.manager, fn, [cid(), b.c1, ...args, old]))]).toEqual([fn, "queue_moved_on"]);
    }
    expect((await b.entry(t0.queue_entry_id)).state).toBe("called");
    expect((await b.entry(t1.queue_entry_id)).state).toBe("waiting");
    // Somebody else moved up while this screen still showed t1.
    await call(b.desk, "checkout", [cid(), t1.visit_id, null]);
    expect(await errorOf(callNext({ current: t0.queue_entry_id, next: t1.queue_entry_id }))).toBe("queue_moved_on");
    expect((await callNext({ current: t0.queue_entry_id, next: null })).called).toBeNull();
  });

  it("a page loaded before this change still works, and the same press sent twice gives one answer", async () => {
    const t = await b.walkIn(shift);
    const id = cid();
    const first = await call<{ called: string }>(b.manager, "call_next", [id, b.c1]);
    expect(first.called).toBe(t.queue_entry_id);
    expect(await call(b.manager, "call_next", [id, b.c1, { current: null, next: t.queue_entry_id }])).toEqual(first);
  });

  it("Finish asks only about the visitor at the counter: a new arrival does not refuse it", async () => {
    const t = await b.walkIn(shift);
    await callNext();
    await b.walkIn(shift);
    expect((await call<{ served: string }>(b.manager, "finish_visitor", [cid(), b.c1, { current: t.queue_entry_id }])).served).toBe(t.queue_entry_id);
  });
});

describe("the counter's own list", () => {
  type View = { stats: { served_today: number; median_today: number | null }; served: { id: string; low_confidence: boolean }[] };
  it("counts everybody served, also when the length was a guess", async () => {
    const t = await b.walkIn(shift);
    await callNext();
    await b.calledAgo(t.queue_entry_id, 10);
    await call(b.desk, "checkout", [cid(), t.visit_id, null]);
    const v = await call<View>(b.manager, "counter_view", [b.c1]);
    expect(v.served.find((r) => r.id === t.queue_entry_id)?.low_confidence).toBe(true);
    expect(v.stats.served_today).toBe(v.served.length);
  });
});

describe("undo after a Finish", () => {
  const finish = () => call<{ event_id: string }>(b.manager, "finish_visitor", [cid(), b.c1, null]);
  const undo = (eventId: string) => errorOf(call(b.manager, "undo_event", [cid(), eventId]));
  it("is refused once somebody else is at the counter", async () => {
    const [t0, t1] = [await b.walkIn(shift), await b.walkIn(shift)];
    await callNext();
    const f = await finish();
    await callNext();
    expect(await undo(f.event_id)).toBe("cannot_undo");
    expect([(await b.entry(t0.queue_entry_id)).state, (await b.entry(t1.queue_entry_id)).state]).toEqual(["served", "called"]);
  });
  it("is refused once the visit is closed, or the visitor waits again", async () => {
    const t = await b.walkIn(shift);
    await callNext();
    const f = await finish();
    await call(b.desk, "checkout", [cid(), t.visit_id, null]);
    expect(await undo(f.event_id)).toBe("cannot_undo");
    expect(await b.visit(t.visit_id)).toMatchObject({ status: "closed", outcome: "complete" });

    const r = await b.walkIn(shift);
    await callNext();
    const g = await finish();
    await call(b.org.adminId, "mark_returning", [cid(), r.visit_id, b.stop, null]);
    expect(await undo(g.event_id)).toBe("cannot_undo");
    expect((await rows(`select 1 from public.queue_entries where visit_id = $1 and closed_at is null`, [r.visit_id])).length).toBe(1);
  });
  it("a checkout cannot be corrected while another visitor is at that counter", async () => {
    const t = await b.walkIn(shift);
    await callNext();
    await b.calledAgo(t.queue_entry_id, 10);
    const c = await call<{ event_id: string }>(b.desk, "checkout", [cid(), t.visit_id, null]);
    await b.walkIn(shift);
    await callNext();
    expect(await errorOf(call(b.manager, "correct_event", [cid(), c.event_id, "Still here"]))).toBe("cannot_undo");
    expect((await b.visit(t.visit_id)).status).toBe("closed");
  });
});

describe("a visitor who was called, moved back, and served later", () => {
  it("a stop made while they waited belongs to no call: the tap and the report agree", async () => {
    const credited = async () => (await rows(`select 1 from private.facts_for_day($1, $2) where fact = 'onward' and provider_id is not null`, [b.org.locationId, b.today])).length;
    const before = await credited();
    const t = await b.walkIn(shift);
    await callNext();
    for (let i = 0; i < 3; i++) await call(b.manager, "call_again", [cid(), b.c1, null]);
    await call(b.manager, "move_back_and_call_next", [cid(), b.c1, null]);
    const r = await call<{ credited_provider_name: string | null }>(b.org.adminId, "tap", [cid(), b.stop, t.visit_id]);
    expect(r.credited_provider_name).toBeNull();
    await callNext();
    await call(b.manager, "finish_visitor", [cid(), b.c1, null]);
    expect(await credited()).toBe(before);
  });
});

it("a visit checked out days later still counts as served on its own day", async () => {
  const c = await openBranch("lateclose");
  const s = await c.shift(c.c1, c.leena, -60, 240);
  const t = await c.walkIn(s);
  await call(c.manager, "call_next", [cid(), c.c1, null]);
  const day = (await one<{ d: string }>(`select ($1::date - 2)::text d`, [c.today])).d;
  await rows(`alter table public.events disable trigger user`);
  await rows(`update public.events set occurred_at = occurred_at - interval '2 days', data = jsonb_set(data, '{business_date}', to_jsonb($1::text)) where location_id = $2`, [day, c.org.locationId]);
  await rows(`alter table public.events enable trigger user`);
  await rows(`update public.visits set business_date = $1::date, checked_in_at = checked_in_at - interval '2 days' where id = $2`, [day, t.visit_id]);
  await rows(`update public.queue_entries set entered_at = entered_at - interval '2 days', last_called_at = last_called_at - interval '2 days' where visit_id = $1`, [t.visit_id]);
  await call(c.desk, "checkout", [cid(), t.visit_id, null]);
  const n = async (d: string, fact: string) => (await rows(`select 1 from private.facts_for_day($1, $2) where fact = $3`, [c.org.locationId, d, fact])).length;
  expect(await n(day, "served_visit")).toBe(1);
  expect(await n(c.today, "served_visit")).toBe(0);
});

it("every open screen of a queue hears that a waiting visitor left", async () => {
  const t = await b.walkIn(shift);
  const q = await one<{ queue_id: string }>(`select queue_id from public.queue_entries where id = $1`, [t.queue_entry_id]);
  const topics = await as(b.desk, async (c) => {
    await c.query("reset role");
    await c.query(`create temp table sent (topic text)`);
    await c.query(`grant all on sent to public`);
    await c.query(`create or replace function private.broadcast(p_topic text, p_kind text, p_ids jsonb default '{}') returns void language sql as $$ insert into pg_temp.sent values (p_topic) $$`);
    await c.query("set local role authenticated");
    await c.query(`select public.checkout($1, $2, null)`, [cid(), t.visit_id]);
    await c.query("reset role");
    return (await c.query(`select topic from pg_temp.sent`)).rows.map((r) => r.topic as string);
  });
  expect(topics).toContain(`queue:${q.queue_id}`);
});
