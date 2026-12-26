/** Real and unknown accounts get the same answers, and wrong passwords are counted by name and address together (D-0283). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, closeDb, db, errorOf, makeOrg, makeUser, SERVER_SECRET, type Org } from "./helpers";

let org: Org;
let seq = 0;
beforeAll(async () => { org = await makeOrg("answers"); });
afterAll(closeDb);

const sql = async (q: string, args: unknown[] = []) => (await (await db()).query(q, args)).rows;
const anon = async (q: string, args: unknown[]) => (await as(null, (c) => c.query(q, args), { role: "anon", commit: true })).rows[0].r as Record<string, unknown>;
type Try = { ok: boolean; reason?: string; user_id?: string; try?: string; locked_until?: string };
const start = (id: string, ip: string) => anon(`select public.auth_login_lookup($1, $2, $3, true) r`, [SERVER_SECRET, id, ip]) as Promise<Try>;
const judged = (t: Try, right: boolean | null) => anon(`select public.auth_try_done($1, $2, $3) r`, [SERVER_SECRET, t.try, right]);
/** What a wrong password does, as the app does it. */
async function wrong(id: string, ip: string): Promise<string | undefined> {
  const t = await start(id, ip);
  if (t.user_id) await anon(`select public.auth_login_result($1, $2, false, $3, $4) r`, [SERVER_SECRET, t.user_id, ip, t.try]);
  return t.reason;
}
const address = () => `198.51.100.${++seq}`;
const person = async () => {
  const id = await makeUser(org, "front_desk");
  return { id, ...(await sql(`select username, email from public.users where id = $1`, [id]))[0] as { username: string; email: string } };
};

describe("the lock on wrong passwords", () => {
  it("closes the name at that address after five, for 15 minutes; the person elsewhere signs in", async () => {
    const [p, theirs, attacker] = [await person(), address(), address()];
    for (let i = 0; i < 5; i++) expect(await wrong(p.username, attacker)).toBeUndefined();
    const r = await start(p.username.toUpperCase(), attacker);
    expect(r).toMatchObject({ ok: false, reason: "locked" });
    const left = new Date(r.locked_until!).getTime() - Date.now();
    expect(left).toBeGreaterThan(14 * 60_000);
    expect(left).toBeLessThanOrEqual(15 * 60_000 + 5_000);
    expect(await start(p.username, theirs)).toMatchObject({ ok: true, user_id: p.id });
    expect((await sql(`select count(*)::int n from public.audit_logs where action = 'auth.locked' and resource_id = $1`, [p.id]))[0].n).toBe(1);
    expect(await sql(`select actor_kind, diff from public.audit_logs where action = 'auth.sign_in_failed' and resource_id = $1`, [p.id]))
      .toEqual(Array(5).fill({ actor_kind: "public", diff: { method: "password" } }));
  });

  it("answers a name nobody has in the same way, step by step", async () => {
    const p = await person();
    const seen = async (name: string) => {
      const ip = address();
      const out = [];
      for (let i = 0; i < 7; i++) out.push(await wrong(name, ip).then((r) => (r === "unknown" ? undefined : r)));
      return out;
    };
    expect(await seen("nobody.here")).toEqual(await seen(p.username));
    // Another spelling of the same unknown number is the same name.
    const ip = address();
    for (let i = 0; i < 5; i++) await wrong("98123 77001", ip);
    expect((await start("+91 98123-77001", ip)).reason).toBe("locked");
  });

  it("does not tell that a username and an email belong together", async () => {
    const [p, ip] = [await person(), address()];
    for (let i = 0; i < 5; i++) await wrong(p.username, ip);
    expect((await start(p.username, ip)).reason).toBe("locked");
    expect(await start(p.email, ip)).toMatchObject({ ok: true });
  });

  it("counts a try before it is judged, so many at once give no extra guesses", async () => {
    const [p, ip] = [await person(), address()];
    const tries = [];
    for (let i = 0; i < 8; i++) tries.push(await start(p.username, ip));
    expect(tries.filter((t) => t.ok)).toHaveLength(5);
    await judged(tries[4]!, true); // the fifth was right after all
    expect(await start(p.username, ip)).toMatchObject({ ok: true });
  });

  it("forgets a try that could not be judged, and starts again after a right one", async () => {
    const [p, ip] = [await person(), address()];
    for (let i = 0; i < 9; i++) await judged(await start(p.username, ip), null);
    for (let i = 0; i < 4; i++) await wrong(p.username, ip);
    await judged(await start(p.username, ip), true);
    for (let i = 0; i < 4; i++) await wrong(p.username, ip);
    expect(await start(p.username, ip)).toMatchObject({ ok: true });
  });

  it("after 50 wrong ones in an hour from many addresses, lets in only an address the name has signed in from", async () => {
    const [p, home] = [await person(), address()];
    await judged(await start(p.username, home), true);
    for (let a = 0; a < 10; a++) { const ip = address(); for (let i = 0; i < 5; i++) await wrong(p.username, ip); }
    expect((await start(p.username, address())).reason).toBe("locked");
    expect(await start(p.username, home)).toMatchObject({ ok: true });
  });

  it("keeps no name or number typed", async () => {
    await wrong("someone@private.example", address());
    const rows = await sql(`select * from private.sign_in_tries`);
    expect(JSON.stringify(rows)).not.toContain("private.example");
  });
});

describe("an emailed code", () => {
  const request = (id: string) => anon(`select public.auth_otp_request($1, $2, 'sign_in', $3) r`, [SERVER_SECRET, id, address()]);
  const canTry = (uid: unknown, req: unknown) => anon(`select public.auth_otp_can_try($1, $2, $3) r`, [SERVER_SECRET, uid ?? null, req]);
  const wrongCode = (uid: unknown, req: unknown) => anon(`select public.auth_otp_result($1, $2, false, '198.51.100.250', $3) r`, [SERVER_SECRET, uid ?? null, req]);

  it("is asked for, tried and used up in the same way for a name nobody has", async () => {
    const p = await person();
    const seen = async (name: string) => {
      const out: unknown[] = [];
      const first = await request(name);
      out.push(first.ok, typeof first.request);
      for (let i = 0; i < 4; i++) out.push(await canTry(first.user_id, first.request), await wrongCode(first.user_id, first.request));
      const second = await request(name);
      const third = await request(name);
      out.push(await canTry(second.user_id, second.request), await canTry(third.user_id, third.request), await request(name));
      return out;
    };
    const real = await seen(p.username);
    expect(await seen("nobody.there")).toEqual(real);
    expect(real.at(-1)).toEqual({ ok: false, reason: "too_many_codes" });
    expect(real.slice(-3, -1)).toEqual([false, true]); // a new code replaces the one before
  });

  it("goes to one person at most three times in five minutes, whichever of their names is typed; nobody is told", async () => {
    const p = await person();
    for (let i = 0; i < 3; i++) expect((await request(p.username)).user_id).toBe(p.id);
    const other = await request(p.email);
    expect(other.ok).toBe(true);
    expect(other.user_id ?? null).toBeNull(); // nothing to send
  });

  it("is still the way in while wrong passwords have closed the name", async () => {
    const [p, ip] = [await person(), address()];
    for (let i = 0; i < 5; i++) await wrong(p.username, ip);
    expect(await request(p.username)).toMatchObject({ ok: true, user_id: p.id });
  });
});

describe("the second step", () => {
  it("closes for the account after five wrong codes in ten minutes, wherever they come from, and leaves the password open", async () => {
    const p = await person();
    const wrongApp = () => anon(`select public.auth_totp_result($1, $2, null, $3) r`, [SERVER_SECRET, p.id, address()]);
    for (let i = 0; i < 4; i++) await wrongApp();
    expect(await anon(`select public.auth_totp_get($1, $2) r`, [SERVER_SECRET, p.id])).toEqual({ ok: false, reason: "none" });
    await wrongApp();
    expect(await anon(`select public.auth_totp_get($1, $2) r`, [SERVER_SECRET, p.id])).toEqual({ ok: false, reason: "locked" });
    expect(await anon(`select public.auth_otp_request($1, $2, 'second_factor', $3) r`, [SERVER_SECRET, p.email, address()])).toEqual({ ok: false, reason: "locked" });
    expect(await start(p.username, address())).toMatchObject({ ok: true });
  });
});

describe("a username", () => {
  it("has at least one letter, so it is never taken for a mobile number", async () => {
    for (const [name, ok] of [["9812377001", false], ["12-34", false], ["1.2_3", false], ["desk1", true], ["1a2", true]] as const) {
      expect([name, (await sql(`select private.username_ok($1) ok`, [name]))[0].ok]).toEqual([name, ok]);
    }
    const p = await person();
    expect(await errorOf(sql(`update public.users set username = '9812377001' where id = $1`, [p.id]))).toContain("users_username_check");
  });
});
