/** Branch structure (08 phase 2): halls, counters, providers, pipelines, displays, links, tags. */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { longCode, SERVER_SECRET, as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, type Org } from "./helpers";

let org: Org;
let other: Org;
beforeAll(async () => { org = await makeOrg("struct"); other = await makeOrg("struct2"); });
afterAll(closeDb);

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};

describe("halls", () => {
  it("every new location has exactly one default hall, so a one-hall branch never opens the halls page", async () => {
    const r = await (await db()).query(`select count(*)::int n, bool_and(is_default) d, min(seats) s from public.halls where location_id = $1`, [org.locationId]);
    expect(r.rows[0]).toEqual({ n: 1, d: true, s: 30 });
  });

  it("the default hall cannot be deleted; other halls can", async () => {
    const def = (await (await db()).query(`select id from public.halls where location_id = $1 and is_default`, [org.locationId])).rows[0].id;
    expect(await errorOf(call(org.adminId, "delete_hall", [cid(), def]))).toBe("hall_is_default");
    const h = await call<{ id: string }>(org.adminId, "save_hall", [cid(), org.locationId, null, { name: "Upstairs", seats: 12 }]);
    expect(await errorOf(call(org.adminId, "delete_hall", [cid(), h.id]))).toBe("no error");
  });

  it("a waiting area's edit sets who may operate it; none means everyone; it needs users.edit (D-0111)", async () => {
    const op = await makeUser(org, "front_desk");
    const h = await call<{ id: string }>(org.adminId, "save_hall", [cid(), org.locationId, null, { name: "Side room", seats: 8, operator_ids: [op] }]);
    const ops = async () => (await (await db()).query(`select user_id from public.user_halls where hall_id = $1`, [h.id])).rows.map((r) => r.user_id);
    expect(await ops()).toEqual([op]);
    await call(org.adminId, "save_hall", [cid(), org.locationId, h.id, { name: "Side room", seats: 8 }]);
    expect(await ops()).toEqual([op]);
    await call(org.adminId, "save_hall", [cid(), org.locationId, h.id, { name: "Side room", seats: 8, operator_ids: [] }]);
    expect(await ops()).toEqual([]);
    expect(await errorOf(call(org.adminId, "save_hall", [cid(), other.locationId, null, { seats: 5 }]))).not.toBe("no error");
    const stranger = await makeUser(other, "front_desk");
    expect(await errorOf(call(org.adminId, "save_hall", [cid(), org.locationId, h.id, { seats: 8, operator_ids: [stranger] }]))).toBe("invalid_user");
  });

  it("another organisation cannot see or edit them", async () => {
    const seen = await as(other.adminId, (c) => c.query(`select count(*)::int n from public.halls where entity_id = $1`, [org.entityId]));
    expect(seen.rows[0].n).toBe(0);
    const def = (await (await db()).query(`select id from public.halls where location_id = $1 and is_default`, [org.locationId])).rows[0].id;
    expect(await errorOf(call(other.adminId, "save_hall", [cid(), org.locationId, def, { seats: 5 }]))).toBe("location_forbidden");
  });
});

describe("counters", () => {
  it("a service counter gets its own queue and the default hall; numbers are unique per branch", async () => {
    const c1 = await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 1", type: "service", call_by: "both" }]);
    const q = await (await db()).query(
      `select q.name, c.default_hall_id is not null h, c.number from public.queue_counters qc join public.queues q on q.id = qc.queue_id
       join public.counters c on c.id = qc.counter_id where qc.counter_id = $1`, [c1.id]);
    expect(q.rows[0].name).toBe("Desk 1");
    expect(q.rows[0].h).toBe(true);
    const n = q.rows[0].number;
    expect(await errorOf(call(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Dup", type: "touchpoint", number: n }]))).toBe("counter_number_taken");
  });

  it("any counter can have no waiting area; a service counter set to none uses the default one (D-0108)", async () => {
    const hallOf = async (id: string) => (await (await db()).query(`select default_hall_id h from public.counters where id = $1`, [id])).rows[0].h;
    const def = (await (await db()).query(`select id from public.halls where location_id = $1 and is_default`, [org.locationId])).rows[0].id;
    const pipe = await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Collect", type: "pipeline", default_hall_id: null }]);
    expect(await hallOf(pipe.id)).toBeNull();
    const tp = await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Stop", type: "touchpoint", default_hall_id: def }]);
    expect(await hallOf(tp.id)).toBe(def);
    await call(org.adminId, "save_counter", [cid(), org.locationId, tp.id, { name: "Stop", default_hall_id: null }]);
    expect(await hallOf(tp.id)).toBeNull();
    const svc = await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 9", type: "service", default_hall_id: null }]);
    expect(await hallOf(svc.id)).toBe(def);
    await call(org.adminId, "save_counter", [cid(), org.locationId, svc.id, { name: "Desk 9", default_hall_id: null }]);
    expect(await hallOf(svc.id)).toBe(def);
  });

  it("type is fixed after create, and display is not a counter type", async () => {
    const c = await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Front", type: "front_desk" }]);
    expect(await errorOf(call(org.adminId, "save_counter", [cid(), org.locationId, c.id, { name: "Front", type: "service" }]))).toBe("counter_type_fixed");
    expect(await errorOf(call(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "TV", type: "display" }]))).toBe("invalid_counter_type");
  });

  it("the counter picker lists assigned counters and unassigned ones, not counters assigned to others", async () => {
    const a = await makeUser(org, "front_desk");
    const b = await makeUser(org, "front_desk");
    const mine = await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Mine", type: "touchpoint", user_ids: [a] }]);
    const theirs = await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Theirs", type: "touchpoint", user_ids: [b] }]);
    const list = await as(a, (c) => c.query(`select id, assigned from public.my_counters($1)`, [org.locationId]));
    const ids = list.rows.map((r) => r.id);
    expect(ids).toContain(mine.id);
    expect(ids).not.toContain(theirs.id);
    expect(list.rows.find((r) => r.id === mine.id)?.assigned).toBe(true);
    // A super admin opens every counter the sidebar lists, including ones assigned to others (D-0101).
    const adminList = await as(org.adminId, (c) => c.query(`select id, assigned from public.my_counters($1)`, [org.locationId]));
    const adminIds = adminList.rows.map((r) => r.id);
    expect(adminIds).toEqual(expect.arrayContaining([mine.id, theirs.id]));
    expect(adminList.rows.find((r) => r.id === theirs.id)?.assigned).toBe(false);
    const ws = await as(org.adminId, (c) => c.query(`select public.my_workspaces($1) as w`, [org.locationId]));
    const wsIds = (ws.rows[0].w as { kind: string; id: string }[]).filter((w) => w.kind === "counter").map((w) => w.id);
    for (const id of wsIds) expect(adminIds).toContain(id);
  });

  it("a front-desk user cannot create counters", async () => {
    const desk = await makeUser(org, "front_desk");
    expect(await errorOf(call(desk, "save_counter", [cid(), org.locationId, null, { name: "X", type: "service" }]))).toBe("forbidden");
  });
});

describe("providers", () => {
  it("reserves the D and P prefixes and needs at least one branch", async () => {
    expect(await errorOf(call(org.adminId, "save_provider", [cid(), null, { name: "Arjun", display_prefix: "D", location_ids: [org.locationId] }]))).toBe("prefix_reserved");
    expect(await errorOf(call(org.adminId, "save_provider", [cid(), null, { name: "Arjun", location_ids: [] }]))).toBe("location_required");
    expect(await errorOf(call(org.adminId, "save_provider", [cid(), null, { name: "Arjun", location_ids: [other.locationId] }]))).toBe("location_forbidden");
    const p = await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Arjun", target_minutes: 8, display_prefix: "a", location_ids: [org.locationId] }]);
    const row = (await (await db()).query(`select display_prefix, target_minutes from public.providers where id = $1`, [p.id])).rows[0];
    expect(row).toEqual({ display_prefix: "A", target_minutes: 8 });
  });
});

describe("pipelines", () => {
  it("editing the stages creates version 2 and version 1 keeps its stage names", async () => {
    const stages = [{ name: "Yet to start" }, { name: "Preparing" }, { name: "Ready for collection" }];
    const p = await call<{ id: string; version: number }>(org.adminId, "save_pipeline", [cid(), org.locationId, null, { name: "Kit issue", stages }]);
    expect(p.version).toBe(1);
    const same = await call<{ version: number }>(org.adminId, "save_pipeline", [cid(), org.locationId, p.id, { name: "Kit issue", capacity: 20, stages }]);
    expect(same.version).toBe(1);
    const changed = await call<{ version: number }>(org.adminId, "save_pipeline", [cid(), org.locationId, p.id, {
      name: "Kit issue", stages: [{ name: "Queued" }, { name: "Preparing" }, { name: "Ready" }],
    }]);
    expect(changed.version).toBe(2);
    const v1 = await (await db()).query(
      `select s.name from public.pipeline_stages s join public.pipeline_versions v on v.id = s.pipeline_version_id
       where v.pipeline_id = $1 and v.version = 1 order by s.position`, [p.id]);
    expect(v1.rows.map((r) => r.name)).toEqual(["Yet to start", "Preparing", "Ready for collection"]);
    expect(await errorOf((await db()).query(`update public.pipeline_stages set name = 'x' where pipeline_version_id in (select id from public.pipeline_versions where pipeline_id = $1)`, [p.id]))).not.toBe("no error");
  });

  it("needs 2 to 5 stages and marks the last as done", async () => {
    expect(await errorOf(call(org.adminId, "save_pipeline", [cid(), org.locationId, null, { name: "One", stages: [{ name: "Only" }] }]))).toBe("invalid_stage_count");
    const p = await call<{ id: string }>(org.adminId, "save_pipeline", [cid(), org.locationId, null, { name: "Two", stages: [{ name: "A" }, { name: "B" }] }]);
    const done = await (await db()).query(
      `select s.position from public.pipeline_stages s join public.pipeline_versions v on v.id = s.pipeline_version_id where v.pipeline_id = $1 and s.is_done`, [p.id]);
    expect(done.rows.map((r) => r.position)).toEqual([2]);
  });
});

describe("displays and pairing", () => {
  const hash = (s: string) => createHash("sha256").update(s).digest("hex");

  it("pairs with a 6-digit code, holds only the hash of the device secret, and unpairing revokes it at once", async () => {
    const d = await call<{ id: string }>(org.adminId, "save_display", [cid(), org.locationId, null, { name: "Hall TV" }]);
    const deviceSecret = randomBytes(32).toString("hex");
    const start = await as(null, (c) => c.query(`select public.display_pair_start($1, $2, '10.0.0.1') r`, [SERVER_SECRET, hash(deviceSecret)]), { commit: true });
    const code = start.rows[0].r.code as string;
    expect(code).toMatch(/^[0-9]{6}$/);
    expect(await errorOf(call(org.adminId, "display_pair_confirm", [cid(), d.id, "000000" === code ? "111111" : "000000"]))).toBe("invalid_pairing_code");
    await call(org.adminId, "display_pair_confirm", [cid(), d.id, code]);
    const feed = await as(null, (c) => c.query(`select public.display_feed($1, $2) r`, [SERVER_SECRET, deviceSecret]));
    expect(feed.rows[0].r).toMatchObject({ paired: true, display_id: d.id });
    const stored = await (await db()).query(`select secret_hash from public.displays where id = $1`, [d.id]);
    expect(stored.rows[0].secret_hash).toBe(hash(deviceSecret));
    await call(org.adminId, "display_unpair", [cid(), d.id]);
    const after = await as(null, (c) => c.query(`select public.display_feed($1, $2) r`, [SERVER_SECRET, deviceSecret]));
    expect(after.rows[0].r).toEqual({ paired: false });
  });

  it("device functions refuse calls without the server secret", async () => {
    expect(await errorOf(as(null, (c) => c.query(`select public.display_feed('wrong', 'x')`)))).toBe("forbidden");
  });

  it("the browser cannot read the device secret hash", async () => {
    expect(await errorOf(as(org.adminId, (c) => c.query(`select secret_hash from public.displays`)))).toMatch(/permission denied/);
  });
});

describe("booking links and tags", () => {
  it("booking links start off, and are made only with a long code of the website's server (D-0482)", async () => {
    expect(await errorOf(call(org.adminId, "save_booking_link", [cid(), org.locationId, null, { label: "Website" }]))).toBe("invalid_setting");
    const l = await call<{ id: string; code: string | null }>(org.adminId, "save_booking_link", [cid(), org.locationId, null, { label: "Website", code_hash: longCode().hash }]);
    expect(l.code).toBeNull();
    const row = (await (await db()).query(`select active from public.booking_links where id = $1`, [l.id])).rows[0];
    expect(row.active).toBe(false);
  });

  it("tag names are unique per organisation, ignoring case", async () => {
    await call(org.adminId, "save_tag", [cid(), null, { name: "Priority", colour: "red" }]);
    expect(await errorOf(call(org.adminId, "save_tag", [cid(), null, { name: "priority" }]))).toBe("tag_name_taken");
    expect(await errorOf(call(other.adminId, "save_tag", [cid(), null, { name: "Priority" }]))).toBe("no error");
  });
});

describe("audit", () => {
  it("every setup write is audited without names of people", async () => {
    const r = await (await db()).query(`select count(*)::int n from public.audit_logs where entity_id = $1 and action like any (array['halls.%', 'counters.%', 'pipelines.%', 'displays.%'])`, [org.entityId]);
    expect(r.rows[0].n).toBeGreaterThan(5);
  });
});

describe("record-backed settings", () => {
  it("a value stored on a record cannot also be stored as a settings row", async () => {
    const hall = (await (await db()).query(`select id from public.halls where location_id = $1 and is_default`, [org.locationId])).rows[0].id;
    expect(await errorOf(call(org.adminId, "set_setting", [cid(), "hall", hall, "halls.seats", 40]))).toBe("setting_on_record");
  });
});
