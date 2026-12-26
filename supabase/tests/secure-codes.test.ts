import { createHash, randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, db, errorOf, makeOrg, SERVER_SECRET, type Org } from "./helpers";

/** Codes nobody can work out, and tries that count even when they fail (D-0289). */
let org: Org;
const deviceHash = () => createHash("sha256").update(randomBytes(32)).digest("hex");
const mine = async (fn: string, args: unknown[]) =>
  (await asCommit(org.adminId, (c) => c.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) r`, args))).rows[0].r;

beforeAll(async () => { org = await makeOrg("codes"); });

/** The same call twice, each time with the ordinary generator put back to the same place. */
async function twice(sql: string, args: () => unknown[] = () => []): Promise<[string, string]> {
  const c = await db();
  const once = async () => {
    await c.query("begin");
    try {
      await c.query("select setseed(0.25)");
      return (await c.query(sql, args())).rows[0].r as string;
    } finally {
      await c.query("rollback");
    }
  };
  return [await once(), await once()];
}

describe("the codes people type", () => {
  it("never come from the ordinary generator, whose next number can be worked out", async () => {
    const [a, b] = await twice("select private.random_code(12) r");
    expect(a).toMatch(/^[A-HJ-NP-Za-z2-9]{12}$/);
    expect(a).not.toBe(b);
    const [x, y] = await twice("select public.display_pair_start($1, $2, '203.0.113.77') ->> 'code' r", () => [SERVER_SECRET, deviceHash()]);
    expect(x).toMatch(/^[0-9]{6}$/);
    expect(x).not.toBe(y);
  });

  it("no function of the product uses the ordinary generator", async () => {
    const { rows } = await (await db()).query(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'private') and p.prosrc ~* '\\mrandom\\s*\\('`);
    expect(rows.map((r) => r.proname)).toEqual([]);
  });

  it("use every digit evenly", async () => {
    const { rows } = await (await db()).query(
      `select ch, count(*)::int n from generate_series(1, 5000) g, lateral regexp_split_to_table(private.random_digits(6 + g * 0), '') ch group by ch`);
    expect(rows).toHaveLength(10);
    for (const r of rows) {
      expect(r.n).toBeGreaterThan(2700);
      expect(r.n).toBeLessThan(3300);
    }
  });
});

describe("a failed try counts", () => {
  it("ten wrong pairing codes in a quarter of an hour close pairing for that person, even with the right code", async () => {
    const display = (await mine("save_display", [cid(), org.locationId, null, { name: "Codes TV" }])).id;
    const started = await as(null, (c) => c.query("select public.display_pair_start($1, $2, '203.0.113.78') r", [SERVER_SECRET, deviceHash()]), { role: "anon", commit: true });
    const code = started.rows[0].r.code as string;
    const wrong = code === "000000" ? "111111" : "000000";
    const said: string[] = [];
    for (let i = 0; i < 11; i++) said.push(await errorOf(mine("display_pair_confirm", [cid(), display, wrong])));
    expect(said).toEqual([...Array(10).fill("invalid_pairing_code"), "rate_limited"]);
    expect(await errorOf(mine("display_pair_confirm", [cid(), display, code]))).toBe("rate_limited");
  });
});
