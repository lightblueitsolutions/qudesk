/** Labels and settings (08 phase 1 checks 3 and 4). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, cid, closeDb, db, errorOf, makeOrg, makeUser, type Org } from "./helpers";

let org: Org;
let second: string;
beforeAll(async () => {
  org = await makeOrg("words");
  const r = await as(org.adminId, (c) => c.query(`select public.create_location($1, '{"name":"Second","location_code":"02","time_zone":"Asia/Dubai","phone":"+971500000001","email":"second@example.invalid"}'::jsonb) as r`, [cid()]), { commit: true });
  second = r.rows[0].r.id;
});
afterAll(closeDb);

async function labelsAt(location: string) {
  const r = await as(org.adminId, (c) => c.query(`select public.app_shell_context($1) as s`, [location]));
  return r.rows[0].s.labels as Record<string, [string, string]>;
}

describe("labels", () => {
  it("resolves pack, then organisation, then location, and resets to the pack", async () => {
    expect((await labelsAt(org.locationId)).provider).toEqual(["Provider", "Providers"]);
    await as(org.adminId, async (c) => {
      await c.query(`select public.set_label($1, null, 'provider', 'Advisor', 'Advisors')`, [cid()]);
      await c.query(`select public.set_label($1, null, 'person', 'Customer', 'Customers')`, [cid()]);
      await c.query(`select public.set_label($1, $2, 'provider', 'Specialist', 'Specialists')`, [cid(), second]);
    }, { commit: true });
    expect((await labelsAt(org.locationId)).provider).toEqual(["Advisor", "Advisors"]);
    expect((await labelsAt(org.locationId)).person).toEqual(["Customer", "Customers"]);
    expect((await labelsAt(second)).provider).toEqual(["Specialist", "Specialists"]);
    await as(org.adminId, (c) => c.query(`select public.reset_label($1, null, 'provider')`, [cid()]), { commit: true });
    expect((await labelsAt(org.locationId)).provider).toEqual(["Provider", "Providers"]);
    expect((await labelsAt(second)).provider).toEqual(["Specialist", "Specialists"]);
  });

  it("refuses unknown keys and users without labels.manage", async () => {
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.set_label($1, null, 'patient', 'X', 'Xs')`, [cid()])))).toBe("unknown_label");
    const desk = await makeUser(org, "front_desk");
    expect(await errorOf(as(desk, (c) => c.query(`select public.set_label($1, null, 'provider', 'X', 'Xs')`, [cid()])))).toBe("forbidden");
  });
});

describe("settings", () => {
  it("a location value overrides the organisation only for that location, and is audited", async () => {
    await as(org.adminId, async (c) => {
      await c.query(`select public.set_setting($1, 'organisation', null, 'clock.seconds', 'false'::jsonb)`, [cid()]);
      await c.query(`select public.set_setting($1, 'location', $2, 'clock.seconds', 'true'::jsonb)`, [cid(), second]);
    }, { commit: true });
    const c = await db();
    const v = async (loc: string) => (await c.query(`select private.setting_value($1, 'clock.seconds', $2) as v`, [org.entityId, loc])).rows[0].v;
    expect(await v(org.locationId)).toBe(false);
    expect(await v(second)).toBe(true);
    const a = await c.query(`select diff from public.audit_logs where entity_id = $1 and action = 'settings.updated' and location_id = $2`, [org.entityId, second]);
    expect(a.rows[0].diff).toMatchObject({ level: "location", after: true });
  });

  it("validates type, level, fixed rows and connections", async () => {
    const set = (level: string, scope: string | null, key: string, value: string) =>
      errorOf(as(org.adminId, (c) => c.query(`select public.set_setting($1, $2, $3, $4, $5::jsonb)`, [cid(), level, scope, key, value])));
    expect(await set("location", org.locationId, "queue.recall_limit", '"lots"')).toBe("invalid_setting");
    expect(await set("location", org.locationId, "queue.recall_limit", "11")).toBe("invalid_setting");
    expect(await set("organisation", null, "queue.recall_limit", "3")).toBe("setting_level_not_allowed");
    expect(await set("organisation", null, "booking.no_mobile_countdown_seconds", "12")).toBe("setting_level_not_allowed");
    // D-0240: the nightly checkout switch is per location only.
    expect(await set("organisation", null, "checkout.day_end_enabled", "false")).toBe("setting_level_not_allowed");
    const conn = (await (await db()).query(`select key, levels[1] as level from public.setting_definitions where needs_connection and type->>'kind' = 'boolean' limit 1`)).rows[0];
    if (conn) expect(await set(conn.level, conn.level === "organisation" ? null : org.locationId, conn.key, "true")).toBe("needs_connection");
  });

  it("returns the first result for a retried client_event_id", async () => {
    const id = cid();
    await as(org.adminId, async (c) => {
      await c.query(`select public.set_setting($1, 'organisation', null, 'guard.same_provider_days', '5'::jsonb)`, [id]);
      await c.query(`select public.set_setting($1, 'organisation', null, 'guard.same_provider_days', '5'::jsonb)`, [id]);
      const n = await c.query(`select count(*)::int n from public.audit_logs where entity_id = $1 and resource_id = 'guard.same_provider_days'`, [org.entityId]);
      expect(n.rows[0].n).toBe(1);
    });
  });
});

describe("location short name (D-0129)", () => {
  const shellLocation = async () => {
    const r = await as(org.adminId, (c) => c.query(`select public.app_shell_context($1) as s`, [second]));
    return (r.rows[0].s.locations as { id: string; short_name: string | null }[]).find((l) => l.id === second)!;
  };
  it("follows the name until somebody types one; saves, trims, clears and reaches the shell; locations.manage only; at most 15 characters (D-0467)", async () => {
    expect((await shellLocation()).short_name).toBe("Second");
    await as(org.adminId, (c) => c.query(`select public.update_location($1, $2, $3)`, [cid(), second, { short_name: "  Two  " }]), { commit: true });
    expect((await shellLocation()).short_name).toBe("Two");
    const desk = await makeUser(org, "front_desk");
    expect(await errorOf(as(desk, (c) => c.query(`select public.update_location($1, $2, $3)`, [cid(), org.locationId, { short_name: "X" }])))).toBe("forbidden");
    await expect(as(org.adminId, (c) => c.query(`select public.update_location($1, $2, $3)`, [cid(), second, { short_name: "x".repeat(16) }]))).rejects.toThrow();
    await as(org.adminId, (c) => c.query(`select public.update_location($1, $2, $3)`, [cid(), second, { short_name: "" }]), { commit: true });
    expect((await shellLocation()).short_name).toBe("Second");
  });
});
