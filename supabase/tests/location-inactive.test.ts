/** v6.1 §7.2 (employee ID unique) and §8.5/§12.2 (Mark a {location} inactive, D-0194, D-0195). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, roleId, type Org } from "./helpers";

let org: Org;
let second: string;

const q = async (user: string, sql: string, args: unknown[] = []) => (await asCommit(user, (c) => c.query(sql, args))).rows[0].r;

beforeAll(async () => {
  org = await makeOrg("locinactive");
  second = (await q(org.adminId, `select public.create_location($1, '{"name":"Second","location_code":"02","phone":"+914840000002","email":"second@example.invalid"}'::jsonb) r`, [cid()])).id;
});
afterAll(closeDb);

describe("employee ID", () => {
  it("is unique within the organisation, ignoring case; blank never clashes", async () => {
    const role = await roleId(org.entityId, "front_desk");
    const make = (emp: string | null) => as(org.adminId, (c) => c.query(`select public.create_user($1, $2) r`, [cid(), {
      username: `e_${cid().slice(0, 8)}`, full_name: "Test User", email: `e-${cid().slice(0, 8)}@example.test`, role_id: role,
      location_ids: [org.locationId], ...(emp === null ? {} : { employee_id: emp }),
    }]), { commit: true });
    await make("EMP-7");
    expect(await errorOf(make("emp-7"))).toBe("employee_id_taken");
    await make(null);
    await make(null);
    await make("");
    const other = await makeOrg("locinactive2");
    const role2 = await roleId(other.entityId, "front_desk");
    await as(other.adminId, (c) => c.query(`select public.create_user($1, $2) r`, [cid(), {
      username: `e_${cid().slice(0, 8)}`, full_name: "Test User", email: `e-${cid().slice(0, 8)}@example.test`, role_id: role2,
      location_ids: [other.locationId], employee_id: "EMP-7",
    }]), { commit: true });
  });
});

describe("mark a location inactive", () => {
  it("needs locations.delete and every location in scope", async () => {
    const manager = await makeUser(org, "branch_manager");
    expect(await errorOf(as(manager, (c) => c.query(`select public.mark_location_inactive($1, $2)`, [cid(), second])))).toBe("forbidden");
    expect(await errorOf(as(manager, (c) => c.query(`select public.location_usage($1)`, [second])))).toBe("forbidden");
  });

  it("refuses while visits are open, and for the last active location", async () => {
    const c = await db();
    const v = await c.query(`insert into public.visits (entity_id, location_id, business_date, kind, token_series, token_number)
      values ($1, $2, current_date, 'walk_in', 'main', 9001) returning id`, [org.entityId, second]);
    const usage = await q(org.adminId, `select public.location_usage($1) r`, [second]);
    expect(usage).toMatchObject({ records: 1, open_visits: 1, upcoming_bookings: 0 });
    expect(await errorOf(as(org.adminId, (x) => x.query(`select public.mark_location_inactive($1, $2)`, [cid(), second])))).toBe("location_open_visits");
    await c.query(`update public.visits set status = 'closed', outcome = 'complete', checked_out_at = now(), checkout_kind = 'manual' where id = $1`, [v.rows[0].id]);
  });

  it("hides it, unpairs its TVs, switches off its links, audits, and reactivates", async () => {
    const c = await db();
    const display = await c.query(`insert into public.displays (entity_id, location_id, name, secret_hash) values ($1, $2, 'Hall TV', 'x-hash-test') returning id`, [org.entityId, second]);
    const cidMark = cid();
    await q(org.adminId, `select public.mark_location_inactive($1, $2) r`, [cidMark, second]);
    // Same client_event_id again: the stored answer, no second change.
    expect(await q(org.adminId, `select public.mark_location_inactive($1, $2) r`, [cidMark, second])).toEqual({ ok: true });
    const mine = await as(org.adminId, (x) => x.query(`select count(*)::int n from public.locations where id = $1 and deleted_at is null`, [second]));
    expect(mine.rows[0].n).toBe(0);
    const scope = await as(org.adminId, (x) => x.query(`select $1 = any (private.my_location_ids()) r`, [second]));
    expect(scope.rows[0].r).toBe(false);
    if (display) {
      const d = await c.query(`select deleted_at is not null gone, secret_hash from public.displays where id = $1`, [display.rows[0].id]);
      expect(d.rows[0]).toEqual({ gone: true, secret_hash: null });
    }
    const audit = await c.query(`select count(*)::int n from public.audit_logs where entity_id = $1 and action = 'locations.marked_inactive' and resource_id = $2`, [org.entityId, second]);
    expect(audit.rows[0].n).toBe(1);
    const list = await q(org.adminId, `select public.list_inactive_locations() r`);
    expect(list.map((x: { id: string }) => x.id)).toEqual([second]);

    // The only active location left cannot go.
    expect(await errorOf(as(org.adminId, (x) => x.query(`select public.mark_location_inactive($1, $2)`, [cid(), org.locationId])))).toBe("location_last");

    await q(org.adminId, `select public.reactivate_location($1, $2) r`, [cid(), second]);
    const back = await as(org.adminId, (x) => x.query(`select $1 = any (private.my_location_ids()) r`, [second]));
    expect(back.rows[0].r).toBe(true);
  });

  it("refuses reactivation when an active location took the same ID", async () => {
    await q(org.adminId, `select public.mark_location_inactive($1, $2) r`, [cid(), second]);
    await q(org.adminId, `select public.create_location($1, '{"name":"Third","location_code":"02","phone":"+914840000003","email":"third@example.invalid"}'::jsonb) r`, [cid()]);
    expect(await errorOf(as(org.adminId, (x) => x.query(`select public.reactivate_location($1, $2)`, [cid(), second])))).toBe("reactivate_conflict");
  });
});
