/** After a change of shift: the visitors left over, the TV, and the first provider's last visitor (D-0301). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, cid, closeDb, errorOf, makeUser } from "./helpers";
import { call, one, openBranch, rows, type OpenBranch, type Token } from "./open-branch";

afterAll(closeDb);
const callNext = async (b: OpenBranch) => (await call<{ called: string | null }>(b.manager, "call_next", [cid(), b.c1, null])).called;
const finish = (b: OpenBranch, user = b.manager) => call<{ served: string }>(user, "finish_visitor", [cid(), b.c1, null]);
const move = (id: string, column: "starts_at" | "ends_at", minutes: number) => rows(`update public.shifts set ${column} = now() + make_interval(mins => $2) where id = $1`, [id, minutes]);
const hallOf = async (shift: string) => (await one<{ hall_id: string }>(`select hall_id from public.shifts where id = $1`, [shift])).hall_id;
type Hall = { columns: { shift_id: string; provider_id: string; waiting: { id: string }[] }[]; returning_soon: { provider_id: string }[] };
const hallDesk = async (b: OpenBranch, shift: string) => call<Hall>(b.manager, "hall_desk_view", [await hallOf(shift)]);
/** Leena's shift ended 2 minutes ago, Arjun's began then. One visitor of Leena is left over, behind two of Arjun. */
async function handedOver(tag: string, overrun = 15) {
  const b = await openBranch(tag);
  const first = await b.shift(b.c1, b.leena, -240, 5, overrun);
  const second = await b.shift(b.c1, b.arjun, 5, 240);
  const [n1, n2, old] = [await b.walkIn(second), await b.walkIn(second), await b.walkIn(first)];
  await move(first, "ends_at", -2);
  await move(second, "starts_at", -2);
  return { b, first, second, n1, n2, old };
}

describe("a visitor left over from the shift before", () => {
  let x: Awaited<ReturnType<typeof handedOver>>;
  beforeAll(async () => { x = await handedOver("leftover"); });

  it("stands in the line of whoever has the counter, and is told the true number before them", async () => {
    const v = await call<{ waiting: { id: string }[] }>(x.b.manager, "counter_view", [x.b.c1]);
    expect(v.waiting.map((w) => w.id)).toEqual([x.n1, x.n2, x.old].map((t) => t.queue_entry_id));
    expect((await call<{ ahead: number }>(x.b.desk, "token_view", [x.old.visit_id])).ahead).toBe(2);
  });

  it("is on one list only, and every screen counts three people", async () => {
    const { b, first, second, old } = x;
    const h = await hallDesk(b, first);
    expect(h.columns.filter((c) => c.waiting.some((w) => w.id === old.queue_entry_id)).map((c) => c.shift_id)).toEqual([second]);
    const sum = (list: { waiting: number }[]) => list.reduce((n, p) => n + p.waiting, 0);
    const desk = await call<{ providers: { shift_id: string; waiting: number }[] }>(b.desk, "front_desk_view", [b.org.locationId, null]);
    expect(desk.providers.find((p) => p.shift_id === second)?.waiting).toBe(3);
    expect(sum(desk.providers)).toBe(3);
    const live = await call<{ providers: { shift_id: string; waiting: number }[] }>(b.manager, "live_view", [b.org.locationId]);
    expect(live.providers.find((p) => p.shift_id === second)?.waiting).toBe(3);
    expect(sum(live.providers)).toBe(3);
    const today = await call<{ waiting: number; most_waiting: { provider: string; n: number } }>(b.org.adminId, "today_summary", [b.org.locationId]);
    expect(today).toMatchObject({ waiting: 3, most_waiting: { provider: "Arjun", n: 3 } });
  });
});

it("while the first shift runs over with its own visitors and no one follows yet, they stay on its list", async () => {
  const b = await openBranch("runsover");
  const first = await b.shift(b.c1, b.leena, -240, 5);
  const second = await b.shift(b.c1, b.arjun, 30, 240);
  const [own, early] = [await b.walkIn(first), await b.walkIn(second)];
  await move(first, "ends_at", -2);
  await move(second, "starts_at", 10);
  const h = await hallDesk(b, first);
  const on = (t: Token) => h.columns.filter((c) => c.waiting.some((w) => w.id === t.queue_entry_id)).map((c) => c.shift_id);
  expect([on(own), on(early)]).toEqual([[first], [second]]);
  expect(await callNext(b)).toBe(own.queue_entry_id);
});

it("a visitor of a shift that was cancelled goes to the running shift of that counter", async () => {
  const b = await openBranch("cancelled");
  const first = await b.shift(b.c1, b.leena, -240, 5);
  const t = await b.walkIn(first);
  await rows(`update public.shifts set status = 'cancelled' where id = $1`, [first]);
  await b.shift(b.c1, b.arjun, -10, 240);
  expect(await callNext(b)).toBe(t.queue_entry_id);
});

it("the TV's next list shows the line of the shift that has the counter", async () => {
  const b = await openBranch("tvnext");
  const first = await b.shift(b.c1, b.leena, -240, 15);
  const second = await b.shift(b.c1, b.arjun, 15, 240);
  await b.walkIn(second);
  const own = await b.walkIn(first);
  const d = await one<{ id: string }>(`insert into public.displays (entity_id, location_id, name) values ($1, $2, 'TV') returning id`, [b.org.entityId, b.org.locationId]);
  await rows(`insert into public.display_counters (entity_id, display_id, counter_id) values ($1, $2, $3)`, [b.org.entityId, d.id, b.c1]);
  type Feed = { next: { token: string }[]; columns: { next: { token: string }[] }[] };
  const { f } = await one<{ f: Feed }>(`select private.display_feed_body(d) f from public.displays d where id = $1`, [d.id]);
  expect(f.next.map((x) => x.token)).toEqual([own.token]);
  expect(f.columns.map((c) => c.next.map((x) => x.token))).toEqual([[own.token]]);
});

describe("the last visitor of a shift", () => {
  it("can be finished by the provider who called them, after the overrun time and after the next shift began", async () => {
    const b = await openBranch("lastone");
    const first = await b.shift(b.c1, b.leena, -240, 5);
    const provider = await makeUser(b.org, "provider");
    const stranger = await makeUser(b.org, "provider");
    await rows(`update public.providers set user_id = $1 where id = $2`, [provider, b.leena]);
    for (const next of [false, true]) {
      await move(first, "ends_at", 5);
      const t = await b.walkIn(first);
      await call(provider, "call_next", [cid(), b.c1, null]);
      await b.calledAgo(t.queue_entry_id, 10);
      await move(first, "ends_at", -16);
      if (next) await b.shift(b.c1, b.arjun, -1, 240);
      expect(await errorOf(finish(b, stranger))).toMatch(/forbidden|no_shift_now/);
      expect((await finish(b, provider)).served).toBe(t.queue_entry_id);
      const e = await one<{ p: string; low: boolean }>(`select data ->> 'provider_id' p, (data ->> 'low_confidence')::boolean low from public.events where kind = 'queue.served' and queue_entry_id = $1`, [t.queue_entry_id]);
      expect(e).toEqual({ p: b.leena, low: false });
    }
  });
});

it("a visitor served by the shift that took over comes back to that provider", async () => {
  const { b, first, second, old } = await handedOver("comeback", 0);
  expect(await call(b.manager, "call_token", [cid(), b.c1, old.queue_entry_id, null])).toBeTruthy();
  await finish(b);
  const h = await hallDesk(b, first);
  expect(h.returning_soon.map((r) => r.provider_id)).toEqual([b.arjun]);
  const r = await call<{ queue_entry_id: string }>(b.org.adminId, "mark_returning", [cid(), old.visit_id, b.stop, null]);
  expect(await one(`select shift_id from public.queue_entries where id = $1`, [r.queue_entry_id])).toEqual({ shift_id: second });
});

it("the message 'you are X away' goes out when a left-over visitor is called", async () => {
  const { b, old } = await handedOver("xaway");
  await rows(`insert into public.settings (entity_id, scope_id, level, key, value) values ($1, $2, 'location', 'messages.places_away_enabled', 'true'), ($1, $2, 'location', 'messages.places_away_count', '2')`, [b.org.entityId, b.org.locationId]);
  const sent = await as(b.manager, async (c) => {
    await c.query("reset role");
    await c.query(`create temp table asked (kind text)`);
    await c.query(`grant all on asked to public`);
    await c.query(`create or replace function private.enqueue_message(p_entity uuid, p_location uuid, p_kind text, p_contact uuid, p_user uuid, p_visit uuid, p_booking uuid, p_order uuid, p_payload jsonb default '{}'::jsonb)
      returns uuid language plpgsql as $$ begin insert into pg_temp.asked values (p_kind); return null; end $$`);
    await c.query("set local role authenticated");
    await c.query(`select public.call_token($1, $2, $3, null)`, [cid(), b.c1, old.queue_entry_id]);
    await c.query("reset role");
    // The messages leave at the end of the action.
    await c.query("set constraints all immediate");
    return (await c.query(`select kind from pg_temp.asked`)).rows.map((r) => r.kind as string);
  });
  expect(sent).toContain("places_away");
});

describe("the next shift started early, and a visitor of the first one comes late", () => {
  /** Leena's line was empty, so Arjun began before his time and serves b1. Then a late visitor of Leena came, and b2 for Arjun. Leena's shift has now ended. */
  async function early(tag: string, withB2: boolean) {
    const b = await openBranch(tag);
    const first = await b.shift(b.c1, b.leena, -240, 12);
    const second = await b.shift(b.c1, b.arjun, 20, 240);
    const provider = await makeUser(b.org, "provider");
    await rows(`update public.providers set user_id = $1 where id = $2`, [provider, b.arjun]);
    const b1 = await b.walkIn(second);
    expect((await call<{ called: string }>(provider, "call_next", [cid(), b.c1, null])).called).toBe(b1.queue_entry_id);
    const late = await b.walkIn(first);
    const b2 = withB2 ? await b.walkIn(second) : null;
    await move(first, "ends_at", -1);
    const v = await call<{ current: { id: string }; waiting: { id: string }[] }>(provider, "counter_view", [b.c1]);
    expect(v.waiting[0]?.id).toBe(late.queue_entry_id);
    return { b, provider, b1, late, b2, seen: { current: v.current.id, next: v.waiting[0]!.id } };
  }

  it("the button calls the visitor it showed, and the same provider goes on", async () => {
    for (const withB2 of [true, false]) {
      const x = await early(`early${withB2}`, withB2);
      expect((await call<{ called: string }>(x.provider, "call_next", [cid(), x.b.c1, x.seen])).called).toBe(x.late.queue_entry_id);
      expect((await call<{ called: string | null }>(x.provider, "call_next", [cid(), x.b.c1, null])).called).toBe(x.b2?.queue_entry_id ?? null);
    }
  });

  it("also after moving the present visitor back", async () => {
    const x = await early("earlyback", false);
    await rows(`update public.queue_entries set recall_count = 9 where id = $1`, [x.b1.queue_entry_id]);
    expect((await call<{ called: string }>(x.provider, "move_back_and_call_next", [cid(), x.b.c1, x.seen])).called).toBe(x.late.queue_entry_id);
  });

  it("the provider who began early keeps the counter after Finish, with only the late visitor waiting", async () => {
    const x = await early("earlyfinish", false);
    await call(x.provider, "finish_visitor", [cid(), x.b.c1, x.seen]);
    expect((await call<{ called: string }>(x.provider, "call_next", [cid(), x.b.c1, null])).called).toBe(x.late.queue_entry_id);
  });
});

it("a missed visitor of the running shift can still be called after the next one has started early", async () => {
  const b = await openBranch("missedearly");
  const first = await b.shift(b.c1, b.leena, -240, 25);
  const second = await b.shift(b.c1, b.arjun, 28, 240);
  const gone = await b.walkIn(first);
  await rows(`update public.queue_entries set state = 'missed' where id = $1`, [gone.queue_entry_id]);
  await b.walkIn(second);
  const v = await call<{ shift: { id: string }; missed: { id: string }[] }>(b.manager, "counter_view", [b.c1]);
  expect(v.shift.id).toBe(second);
  expect(v.missed.map((m) => m.id)).toEqual([gone.queue_entry_id]);
  await call(b.manager, "call_token", [cid(), b.c1, gone.queue_entry_id, null]);
  await finish(b);
  // The visitor came for the first provider, who is still on shift.
  expect(await one(`select data ->> 'provider_id' p from public.events where kind = 'queue.served' and queue_entry_id = $1`, [gone.queue_entry_id])).toEqual({ p: b.leena });
});

it("finding the events of one action uses an index, however long the history is", async () => {
  const c = await one<{ id: string }>(`select id from public.entities limit 1`);
  const plan = await as(null, async (x) => {
    await x.query("reset role");
    await x.query("set local enable_seqscan = off");
    return (await x.query(`explain select e.id from public.events e where e.entity_id = '${c.id}' and coalesce(e.data ->> 'group', e.client_event_id::text) = '${cid()}'`)).rows.map((r) => r["QUERY PLAN"] as string).join("\n");
  });
  expect(plan).toContain("events_group_idx");
});
