/** workspace_view (v6 §13.3 C5): one call returns the same parts the counter page read one by one. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, type Org } from "./helpers";

let org: Org;
let other: Org;
let provUser: string;
let deskCounter: string;
let c1: string;
let tp: string;
let foreign: string;

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};
type Part = { ok: boolean; data?: unknown; code?: string };
type Ws = { counter: { id: string; type: string } | null; health?: Part; view?: Part; lists?: Part; pipes?: Part; halls?: unknown[] };

beforeAll(async () => {
  org = await makeOrg("wsview");
  other = await makeOrg("wsother");
  provUser = await makeUser(org, "provider");
  deskCounter = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Reception", type: "front_desk" }])).id;
  c1 = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 1", type: "service", user_ids: [provUser] }])).id;
  tp = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Kit issue", type: "touchpoint" }])).id;
  foreign = (await call<{ id: string }>(other.adminId, "save_counter", [cid(), other.locationId, null, { name: "Desk 1", type: "service" }])).id;
});
afterAll(closeDb);

describe("workspace_view", () => {
  it("a service counter returns the same view as counter_view", async () => {
    const ws = await call<Ws>(provUser, "workspace_view", [org.locationId, c1, null]);
    expect(ws.counter?.id).toBe(c1);
    expect(ws.view?.ok).toBe(true);
    expect(ws.view?.data).toEqual(await call(provUser, "counter_view", [c1]));
    expect(ws.health).toBeDefined();
  });

  it("the front desk returns its view and lists", async () => {
    const ws = await call<Ws>(org.adminId, "workspace_view", [org.locationId, deskCounter, null]);
    expect(ws.counter?.type).toBe("front_desk");
    expect(ws.view?.ok).toBe(true);
    expect(ws.lists).toBeDefined();
    expect(Array.isArray(ws.halls)).toBe(true);
  });

  it("a touchpoint returns its view", async () => {
    const ws = await call<Ws>(org.adminId, "workspace_view", [org.locationId, tp, null]);
    expect(ws.counter?.type).toBe("touchpoint");
    expect(ws.view).toBeDefined();
  });

  it("another organisation's counter, or in another location, is refused", async () => {
    expect((await call<Ws>(org.adminId, "workspace_view", [org.locationId, foreign, null])).counter).toBeNull();
    expect(await errorOf(call(org.adminId, "workspace_view", [other.locationId, foreign, null]))).toContain("location_forbidden");
  });

  it("each part matches the separate read, refusal included", async () => {
    // Put at the desk, but without a right of the desk (D-0285): the counter is there, its view is refused.
    await (await db()).query(`insert into public.user_counters (entity_id, user_id, counter_id) values ($1, $2, $3) on conflict do nothing`, [org.entityId, provUser, deskCounter]);
    const ws = await call<Ws>(provUser, "workspace_view", [org.locationId, deskCounter, null]);
    const direct = await call(provUser, "front_desk_view", [org.locationId, deskCounter]).then(
      (data) => ({ ok: true, data }),
      (e: Error) => ({ ok: false, code: /QD:([a-z_]+)/.exec(e.message)?.[1] ?? "unexpected" }),
    );
    expect(ws.view).toEqual(direct);
    expect(direct).toEqual({ ok: false, code: "forbidden" });
    await (await db()).query(`delete from public.user_counters where user_id = $1 and counter_id = $2`, [provUser, deskCounter]);
  });

  it("anon cannot call it", async () => {
    const r = await (await db()).query(`select has_function_privilege('anon', 'public.workspace_view(uuid, uuid, uuid)', 'execute') a`);
    expect(r.rows[0].a).toBe(false);
  });
});
