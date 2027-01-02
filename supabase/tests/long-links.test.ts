/** Long links (D-0383, standard §1.6): 32 bytes in the address, only the SHA-256 kept, a new one ends the old one. */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, cid, closeDb, db, errorOf, SERVER_SECRET } from "./helpers";
import { call, one, openBranch, rows, type OpenBranch } from "./open-branch";

const make = () => randomBytes(32).toString("base64url");
const sha = (x: string) => createHash("sha256").update(x).digest("hex");
const server = async <T>(fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 2}`).join(", ");
  return (await as(null, (c) => c.query(`select public.${fn}($1, ${ph}) r`, [SERVER_SECRET, ...args]), { role: "anon", commit: true })).rows[0].r as T;
};

let b: OpenBranch;
let slug: string;
let n = 0;
const ip = () => `10.9.${Math.floor(++n / 250)}.${n % 250}`;
const opens = async (code: string, at = ip()) => (await server<{ ok: boolean }>("link_meta", [slug, code, at])).ok;
const save = (id: string | null, p: Record<string, unknown>) => call<{ id: string; code: string | null; code_hash: string | null }>(b.org.adminId, "save_booking_link", [cid(), b.org.locationId, id, { label: "Website", active: true, ...p }]);
/** A link as the website before D-0383 made it: only a short code. */
const shortOne = async () => (await one<{ id: string; code: string }>(`insert into public.booking_links (entity_id, location_id, label, code, active) values ($1, $2, 'Old', $3, true) returning id, code`,
  [b.org.entityId, b.org.locationId, randomBytes(4).toString("hex")]));
const renew = (id: string, code: string, user = b.org.adminId) => call<{ code_hash: string }>(user, "renew_booking_link", [cid(), id, sha(code)]);

beforeAll(async () => {
  b = await openBranch("longlink");
  slug = (await one<{ slug: string }>(`select slug from public.entities where id = $1`, [b.org.entityId])).slug;
});
afterAll(closeDb);

describe("booking links", () => {
  it("a new link opens by its long code, and the database holds only the SHA-256", async () => {
    const code = make();
    const l = await save(null, { code_hash: sha(code) });
    expect(l).toMatchObject({ code: null, code_hash: sha(code) });
    expect(await opens(code)).toBe(true);
    expect(await opens(sha(code))).toBe(false);
    // The address names no organisation (D-0482); a short code still needs its own.
    expect((await server<{ ok: boolean }>("link_meta", ["", code, ip()])).ok).toBe(true);
    const old = (await shortOne()).code;
    expect([await opens(old), (await server<{ ok: boolean }>("link_meta", ["", old, ip()])).ok]).toEqual([true, false]);
    const kept = await one<{ t: string }>(`select to_jsonb(x)::text || coalesce((select string_agg(to_jsonb(a)::text, '') from public.audit_logs a where a.resource_id = x.id::text), '') t from public.booking_links x where id = $1`, [l.id]);
    expect(kept.t).not.toContain(code);
    await save(l.id, { label: "Shop window" });
    expect(await opens(code), "a change of the label leaves the address alone").toBe(true);
  });

  it("a new address for a long link stops the old one at once", async () => {
    const first = make(), second = make();
    const l = await save(null, { code_hash: sha(first) });
    await renew(l.id, second);
    expect(await opens(second)).toBe(true);
    expect(await opens(first)).toBe(false);
  });

  it("a short link of before works on beside its long one, for 30 days at most or until staff end it", async () => {
    const l = await shortOne();
    const long = make();
    expect(await errorOf(call(b.org.adminId, "end_old_booking_code", [cid(), l.id])), "the only address cannot be ended this way").toBe("not_found");
    await renew(l.id, long);
    expect([await opens(l.code), await opens(long)]).toEqual([true, true]);
    expect((await one<{ d: number }>(`select round(extract(epoch from code_ends_at - now()) / 86400)::int d from public.booking_links where id = $1`, [l.id])).d).toBe(30);
    await renew(l.id, make());
    expect((await one<{ ok: boolean }>(`select code_ends_at <= now() + interval '30 days' ok from public.booking_links where id = $1`, [l.id])).ok, "another new one gives the short one no more time").toBe(true);
    await call(b.org.adminId, "end_old_booking_code", [cid(), l.id]);
    expect(await opens(l.code)).toBe(false);
  });

  it("wrong short codes never close a long link for the same address, and unknown long ones do not count", async () => {
    const code = make(), at = ip();
    await save(null, { code_hash: sha(code) });
    for (let i = 0; i < 12; i++) await opens(make(), at);
    const short = (await shortOne()).code;
    expect(await opens(short, at)).toBe(true);
    for (let i = 0; i < 12; i++) await opens(`zz${String(i).padStart(3, "0")}`, at);
    expect(await opens(short, at)).toBe(false);
    expect(await opens(code, at)).toBe(true);
  });

  it("only who manages the links makes a new address, and it is in the change log", async () => {
    const l = await save(null, { code_hash: sha(make()) });
    expect(await errorOf(renew(l.id, make(), b.desk))).toBe("forbidden");
    expect(await errorOf(call(b.org.adminId, "renew_booking_link", [cid(), l.id, "short"]))).toBe("invalid_setting");
    await renew(l.id, make());
    expect((await rows<{ action: string }>(`select action from public.audit_logs where resource_id = $1 order by created_at, seq`, [l.id])).map((r) => r.action)).toEqual(["booking_links.created", "booking_links.renewed"]);
  });
});

describe("the code behind a printed QR", () => {
  const at = async (days: number) => (await one<{ t: string }>(`select (now() + make_interval(days => $1))::text t`, [days])).t;

  it("opens the organisation's address by a registered long code, until its end", async () => {
    await (await db()).query(`insert into public.settings (entity_id, level, scope_id, key, value) values ($1, 'location', $2, 'print.qr_enabled', 'true'), ($1, 'location', $2, 'print.qr_destination', '"https://example.test/review"')`, [b.org.entityId, b.org.locationId]);
    const code = make();
    expect(await server("qr_open", [code, ip()])).toBeNull();
    expect(await server("qr_register", [b.org.locationId, sha(code), await at(40)])).toBe(true);
    expect(await server("qr_register", [b.org.locationId, sha(code), await at(40)]), "the second server process").toBe(true);
    expect(await server("qr_open", [code, ip()])).toBe("https://example.test/review");
    await (await db()).query(`update private.qr_codes set expires_at = now() - interval '1 second' where code_hash = $1`, [sha(code)]);
    expect(await server("qr_open", [code, ip()])).toBeNull();
  });

  it("is refused without the server's secret, for a made-up branch and for an end too far away", async () => {
    const raw = (args: unknown[]) => errorOf(as(null, (c) => c.query(`select public.qr_register($1, $2, $3, $4)`, args), { role: "anon" }));
    expect(await raw(["wrong", b.org.locationId, sha(make()), await at(40)])).toBe("forbidden");
    expect(await raw([SERVER_SECRET, b.org.locationId, sha(make()), await at(400)])).toBe("invalid_setting");
    expect(await server("qr_register", [cid(), sha(make()), await at(40)])).toBe(false);
  });

  it("a print says which branch it belongs to", async () => {
    const visit = (await b.walkIn(await b.shift(b.c1, b.leena, -30, 120))).visit_id;
    expect(await call<{ location_id: string }>(b.desk, "print_token", [visit, false])).toMatchObject({ location_id: b.org.locationId });
  });
});
