/** Editable organisation settings and live settings changes (D-0127, D-0128). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, cid, closeDb, db, errorOf, makeOrg, makeUser, signedIn, type Org } from "./helpers";

let org: Org;
beforeAll(async () => {
  org = await makeOrg("orgedit");
});
afterAll(closeDb);

const code = async (id: string) => (await (await db()).query(`select location_code from public.locations where id = $1`, [id])).rows[0].location_code as string;
const entity = async () => (await (await db()).query(`select name from public.entities where id = $1`, [org.entityId])).rows[0];

describe("organisation settings", () => {
  it("renames the organisation and audits it", async () => {
    await as(org.adminId, (c) => c.query(`select public.update_organisation($1, '{"name":"Renamed Centre"}'::jsonb)`, [cid()]), { commit: true });
    expect((await entity()).name).toBe("Renamed Centre");
    const a = await (await db()).query(`select count(*)::int n from public.audit_logs where entity_id = $1 and action = 'organisations.updated'`, [org.entityId]);
    expect(a.rows[0].n).toBeGreaterThan(0);
  });

  it("edits a location's own ID with uniqueness checks (its format: user-and-location-ids.test.ts)", async () => {
    const r = await as(org.adminId, (c) => c.query(`select public.create_location($1, '{"name":"Second","location_code":"02","phone":"+914840000002","email":"second@example.invalid"}'::jsonb) r`, [cid()]), { commit: true });
    const second = r.rows[0].r.id as string;
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.update_location($1, $2, '{"location_code":"01"}'::jsonb)`, [cid(), second])))).toBe("location_code_taken");
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.update_location($1, $2, '{"location_code":"A B"}'::jsonb)`, [cid(), second])))).toBe("invalid_location_code");
    await as(org.adminId, (c) => c.query(`select public.update_location($1, $2, '{"location_code":"07"}'::jsonb)`, [cid(), second]), { commit: true });
    expect(await code(second)).toBe("07");
  });

  it("refuses users without settings.manage", async () => {
    const desk = await makeUser(org, "front_desk");
    expect(await errorOf(as(desk, (c) => c.query(`select public.update_organisation($1, '{"name":"X"}'::jsonb)`, [cid()])))).toBe("forbidden");
  });

  it("broadcasts settings.changed once per change to the organisation topic, which members may join", async () => {
    const d = await db();
    await d.query(`delete from realtime.sent where topic = $1`, [`entity:${org.entityId}`]);
    await as(org.adminId, async (c) => {
      await c.query(`select public.update_organisation($1, '{"name":"Live Centre"}'::jsonb)`, [cid()]);
      await c.query(`select public.update_organisation($1, '{"default_time_format":"24h"}'::jsonb)`, [cid()]);
    }, { commit: true });
    const sent = await d.query(`select event, payload from realtime.sent where topic = $1`, [`entity:${org.entityId}`]);
    expect(sent.rows).toHaveLength(1);
    expect(sent.rows[0].event).toBe("settings.changed");
    expect(Object.keys(sent.rows[0].payload)).toEqual(["kind"]);
    const desk = await makeUser(org, "front_desk");
    const topicsOf = async (sub: string) => (await d.query(
      `select set_config('request.jwt.claims', $1, false), private.my_realtime_topics() t`, [JSON.stringify(await signedIn(sub))])).rows[0].t as string[];
    expect(await topicsOf(desk)).toContain(`entity:${org.entityId}`);
    const other = await makeOrg("orgedit-other");
    expect(await topicsOf(other.adminId)).not.toContain(`entity:${org.entityId}`);
    await d.query(`select set_config('request.jwt.claims', '', false)`);
  });
});
