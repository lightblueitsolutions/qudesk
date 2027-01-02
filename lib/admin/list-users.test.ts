import { beforeEach, describe, expect, it, vi } from "vitest";

/** A small stand-in for the database: it keeps to `in`, `eq`, the order by name and the range, and refuses an address that is too long. */
const db = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, broken: "" }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => {
  const from = (table: string) => {
    let rows = db.tables[table] ?? [];
    let error: unknown = null;
    const q: Record<string, unknown> = {};
    const same = () => q;
    q.select = same; q.is = same; q.or = same;
    q.order = same;
    q.eq = (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return q; };
    q.in = (k: string, v: unknown[]) => { if (v.length > 200) error = { message: "URI too long" }; rows = rows.filter((r) => v.includes(r[k])); return q; };
    q.range = (a: number, b: number) => { rows = [...rows].sort((x, y) => String(x.full_name).localeCompare(String(y.full_name))).slice(a, Math.min(b + 1, a + 1000)); return q; };
    q.then = (done: (v: unknown) => unknown) => Promise.resolve(done(error || db.broken === table ? { data: null, error: error ?? { code: "57014" } } : { data: rows, error: null }));
    return q;
  };
  return { supabaseServer: async () => ({ from }) };
});
const { listUsers } = await import("./data");

const people = Array.from({ length: 330 }, (_, i) => ({ id: `u${i}`, full_name: `Person ${String((i * 7) % 330).padStart(3, "0")}`, role_id: "r1", status: "active" }));
beforeEach(() => {
  db.broken = "";
  db.tables = { users: people, roles: [], user_locations: people.map((p) => ({ user_id: p.id, location_id: "here" })) };
});

describe("the people of one location", () => {
  it("are all reached, 50 to a page and in the order of their names, however many work there", async () => {
    const got: string[] = [];
    for (let page = 1, more = true; more; page++) {
      const r = await listUsers(page, "", { locationId: "here" });
      expect(r.rows.length).toBeLessThanOrEqual(50);
      got.push(...r.rows.map((u) => u.full_name));
      more = r.more;
    }
    expect(got).toEqual(people.map((p) => p.full_name).sort());
  });
  it("is an error, not an empty list, when it can't be read", async () => {
    db.broken = "users";
    await expect(listUsers(1, "", {})).rejects.toThrow();
  });
});
