/** Fixed rules of the standard that hold for the whole database (v8.1 §1.6, §12.4; D-0482, D-0483). */
import { afterAll, describe, expect, it } from "vitest";
import { REPORTS } from "@/lib/reports/catalogue";
import { landingNeed } from "@/lib/nav/landing";
import { settingsSections } from "@/lib/nav/settings";
import { GENERIC_LABELS, createT } from "@/lib/labels/format";
import { closeDb, db, makeOrg, roleId } from "./helpers";

afterAll(closeDb);

const rows = async <T>(sql: string) => (await (await db()).query(sql)).rows as T[];

describe("phone numbers", () => {
  it("every column that holds one takes it only with its country code", async () => {
    const columns = await rows<{ t: string; c: string; rule: string | null }>(`
      select a.attrelid::regclass::text t, a.attname c,
        (select string_agg(pg_get_constraintdef(k.oid), ' ') from pg_constraint k where k.conrelid = a.attrelid and k.contype = 'c' and a.attnum = any (k.conkey)) rule
      from pg_attribute a join pg_class r on r.oid = a.attrelid join pg_type y on y.oid = a.atttypid
      where r.relkind in ('r', 'p') and r.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and a.attnum > 0 and not a.attisdropped
        and y.typname = 'text' and a.attname ~ '(phone|mobile)' and a.attname <> 'phone_last4' order by 1, 2`);
    expect(columns.length).toBeGreaterThan(5);
    expect(columns.filter((x) => !x.rule?.includes("^\\+[1-9][0-9]{6,14}$")).map((x) => `${x.t}.${x.c}`)).toEqual([]);
  });
});

describe("public addresses", () => {
  it("no function of the database makes a short code any more", async () => {
    const makers = await rows<{ f: string }>(`select p.oid::regprocedure::text f from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
      and p.prosrc ~ '(insert into|update) public\\.(booking_links|qr_links)' and p.prosrc ~ 'random_code|gen_random_bytes'`);
    expect(makers).toEqual([]);
  });
});

describe("a start page", () => {
  it("may be chosen by exactly those who may open it: the database and the website ask for the same rights", async () => {
    const org = await makeOrg("startpage");
    const role = await roleId(org.entityId, "viewer");
    const paths = ["/today", "/live", "/bookings", "/register", "/shifts", "/displays/preview", ...REPORTS.map((r) => `/reports/${r.id}`),
      ...settingsSections(createT(GENERIC_LABELS)).map((s) => `/settings/${s.id}`)];
    const c = await db();
    const wrong: string[] = [];
    const every = (await rows<{ key: string }>(`select key from public.permission_catalogue order by 1`)).map((x) => x.key);
    const allowed = async (keys: string[], path: string) => {
      await c.query(`delete from public.role_permissions where role_id = $1`, [role]);
      await c.query(`insert into public.role_permissions (entity_id, role_id, permission_key) select $1, $2, unnest($3::text[])`, [org.entityId, role, keys]);
      return (await c.query(`select private.landing_page_allowed($1, null, $2, array[$3]::uuid[], $4) ok`, [org.entityId, role, org.locationId, path])).rows[0].ok as boolean;
    };
    for (const path of paths) {
      const need = landingNeed(path)!.any.filter((k) => every.includes(k));
      for (const k of need) if (!(await allowed([k], path))) wrong.push(`${path} refused with ${k}`);
      if (await allowed(every.filter((k) => !need.includes(k)), path)) wrong.push(`${path} allowed without ${need.join(" or ")}`);
    }
    expect(wrong).toEqual([]);
  });
});
