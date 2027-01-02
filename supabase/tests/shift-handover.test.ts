/** Two providers one after the other at the same counter: the running shift keeps it (D-0301). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cid, closeDb, errorOf } from "./helpers";
import { call, one, openBranch, rows, type OpenBranch, type Token } from "./open-branch";

type View = { shift: { id: string; provider_name: string } | null; waiting: { id: string }[]; current: { id: string } | null };
type Hall = { columns: { shift_id: string; calls_now: boolean; waiting: { id: string }[]; current: { id: string } | null }[] };
afterAll(closeDb);

const callNext = async (b: OpenBranch) => (await call<{ called: string | null }>(b.manager, "call_next", [cid(), b.c1, null])).called;
const finish = (b: OpenBranch) => call(b.manager, "finish_visitor", [cid(), b.c1, null]);
const view = (b: OpenBranch) => call<View>(b.manager, "counter_view", [b.c1]);
const creditOf = async (entryId: string) => (await one<{ p: string }>(`select data ->> 'provider_id' p from public.events where kind = 'queue.served' and queue_entry_id = $1`, [entryId])).p;

describe("15 minutes before the change of shift", () => {
  let b: OpenBranch;
  let first: string;
  let second: string;
  let a1: Token;
  let early: Token;
  let a2: Token;
  beforeAll(async () => {
    b = await openBranch("handover");
    first = await b.shift(b.c1, b.leena, -240, 15);
    second = await b.shift(b.c1, b.arjun, 15, 240);
    [a1, early, a2] = [await b.walkIn(first), await b.walkIn(second), await b.walkIn(first)];
  });

  it("the running shift holds the counter and sees only its own visitors", async () => {
    const v = await view(b);
    expect(v.shift).toMatchObject({ id: first, provider_name: "Leena" });
    expect(v.waiting.map((w) => w.id)).toEqual([a1.queue_entry_id, a2.queue_entry_id]);
  });

  it("the waiting area's desk shows each shift its own visitors, and one of them calls", async () => {
    const hall = await one<{ hall_id: string }>(`select hall_id from public.shifts where id = $1`, [first]);
    const h = await call<Hall>(b.manager, "hall_desk_view", [hall.hall_id]);
    const col = (id: string) => h.columns.find((c) => c.shift_id === id)!;
    expect(col(first).waiting.map((w) => w.id)).toEqual([a1.queue_entry_id, a2.queue_entry_id]);
    expect(col(second).waiting.map((w) => w.id)).toEqual([early.queue_entry_id]);
    expect([col(first).calls_now, col(second).calls_now]).toEqual([true, false]);
  });

  it("the waiting area's desk shows whole numbers only to somebody who may see them (D-0485)", async () => {
    const hall = await one<{ hall_id: string }>(`select hall_id from public.shifts where id = $1`, [first]);
    const phones = async () => JSON.stringify(await call<Hall>(b.manager, "hall_desk_view", [hall.hall_id])).match(/"phone":"[^"]*"/g) ?? [];
    const whole = await phones();
    expect(whole.length).toBeGreaterThan(0);
    expect(whole.every((p) => /\+\d{12}"$/.test(p)), whole.join()).toBe(true);
    const gone = await one<{ role_id: string }>(`delete from public.role_permissions p using public.users u where u.id = $1 and p.role_id = u.role_id and p.permission_key = 'contacts.phone_full' returning p.role_id`, [b.manager]);
    const masked = await phones();
    expect(masked).toHaveLength(whole.length);
    expect(masked.some((p) => /\d{6}/.test(p)), masked.join()).toBe(false);
    await one(`insert into public.role_permissions (role_id, permission_key, entity_id) select id, 'contacts.phone_full', entity_id from public.roles where id = $1`, [gone.role_id]);
  });

  it("each token is told how many go before it", async () => {
    const ahead = async (t: Token) => (await call<{ ahead: number }>(b.desk, "token_view", [t.visit_id])).ahead;
    expect([await ahead(a1), await ahead(a2), await ahead(early)]).toEqual([0, 1, 2]);
  });

  it("the front desk counts each provider's own visitors", async () => {
    const f = await call<{ providers: { shift_id: string; waiting: number }[] }>(b.desk, "front_desk_view", [b.org.locationId, null]);
    const n = (id: string) => f.providers.find((p) => p.shift_id === id)!.waiting;
    expect([n(first), n(second)]).toEqual([2, 1]);
  });

  it("the running shift calls its visitors in order and cannot take the next provider's", async () => {
    expect(await callNext(b)).toBe(a1.queue_entry_id);
    expect(await errorOf(call(b.manager, "call_token", [cid(), b.c1, early.queue_entry_id, null]))).toBe("not_in_this_queue");
    expect(await callNext(b)).toBe(a2.queue_entry_id);
    expect((await view(b)).shift?.id).toBe(first);
    expect(await creditOf(a1.queue_entry_id)).toBe(b.leena);
  });

  it("when its queue is empty the next shift may start early, and is not interrupted", async () => {
    await finish(b);
    expect((await view(b)).shift?.id).toBe(second);
    expect(await callNext(b)).toBe(early.queue_entry_id);
    // Someone still comes for the first provider: they get the counter back once the visitor there is done.
    const late = await b.walkIn(first);
    expect((await view(b)).shift?.id).toBe(second);
    await finish(b);
    expect(await creditOf(early.queue_entry_id)).toBe(b.arjun);
    expect((await view(b)).shift?.id).toBe(first);
    expect(await callNext(b)).toBe(late.queue_entry_id);
    await finish(b);
  });

  it("with nobody waiting for either, the provider on shift keeps the counter", async () => {
    expect((await view(b)).shift?.id).toBe(first);
  });
});

describe("after the change of shift", () => {
  it("the new shift has the counter; whoever is left over is called by it and counts as its service", async () => {
    const b = await openBranch("handedover");
    const first = await b.shift(b.c1, b.leena, -240, 30);
    const [with1, left] = [await b.walkIn(first), await b.walkIn(first)];
    expect(await callNext(b)).toBe(with1.queue_entry_id);
    await rows(`update public.shifts set ends_at = now() - interval '5 minutes' where id = $1`, [first]);
    const second = await b.shift(b.c1, b.arjun, -5, 240);
    const v = await view(b);
    expect(v.shift?.id).toBe(second);
    expect(v.waiting.map((w) => w.id)).toEqual([left.queue_entry_id]);
    expect(await callNext(b)).toBe(left.queue_entry_id);
    await finish(b);
    expect(await creditOf(with1.queue_entry_id)).toBe(b.leena);
    expect(await creditOf(left.queue_entry_id)).toBe(b.arjun);
  });

  it("with a gap before the next shift, the ended one finishes its queue inside its overrun time", async () => {
    const b = await openBranch("gap");
    const first = await b.shift(b.c1, b.leena, -240, 30, 20);
    const t = await b.walkIn(first);
    await rows(`update public.shifts set ends_at = now() - interval '5 minutes' where id = $1`, [first]);
    const second = await b.shift(b.c1, b.arjun, 15, 240);
    expect((await view(b)).shift?.id).toBe(first);
    expect(await callNext(b)).toBe(t.queue_entry_id);
    await finish(b);
    expect((await view(b)).shift?.id).toBe(second);
  });
});
