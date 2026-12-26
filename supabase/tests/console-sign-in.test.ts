/** The Product Admin Console's own sign-in, locks, session and log (standard §24.3 to §24.5, §24.8; D-0363 to D-0367). */
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, closeDb, db, errorOf, makeOrg, type Org } from "./helpers";
import { call, HASH, makeAdmin, newIp, sha, signIn, sql, token, type Admin } from "./console-helpers";

let admin: Admin;
let other: Admin;
let org: Org;
const log = async (n = 1) => (await sql(`select admin_id, action, detail, ip, device from private.platform_audit order by seq desc limit $1`, [n]));
/** One wrong first screen from an address. */
const wrong = async (email: string, ip: string) => {
  const r = await call<{ locked?: boolean; try: number; admin: string | null }>("console_details_try", [email], ip);
  if (r.locked) return "locked";
  await call("console_details_done", [r.try, r.admin, null], ip);
  return "wrong";
};
const forget = () => sql(`delete from private.console_locks`).then(() => sql(`update private.console_tries set counts = false`));

beforeAll(async () => {
  admin = await makeAdmin("first");
  other = await makeAdmin("second");
  org = await makeOrg("console");
});
afterAll(closeDb);

describe("who can call the console's functions", () => {
  it("nobody without the server secret, and no signed-in person of an organisation", async () => {
    const s = await signIn(admin);
    const fns = await sql(`select p.proname f, p.pronargs n from pg_proc p join pg_namespace x on x.oid = p.pronamespace where x.nspname = 'public' and p.proname like 'console\\_%'`);
    expect(fns.length).toBeGreaterThan(20);
    for (const { f, n } of fns) {
      const nulls = Array(Number(n) - 1).fill("null").join(", ");
      const c = await db();
      expect([f, await errorOf(as(null, () => c.query(`select public.${f}('wrong secret'${nulls ? `, ${nulls}` : ""})`), { role: "anon" }))]).toEqual([f, "forbidden"]);
      expect([f, await errorOf(as(org.adminId, () => c.query(`select public.${f}('wrong secret'${nulls ? `, ${nulls}` : ""})`)))]).toEqual([f, expect.stringMatching(/permission denied/)]);
    }
    expect(await call("console_session", [s])).toMatchObject({ email: admin.email });
  });

  it("the tables cannot be read by anybody but the database's owner", async () => {
    const r = await sql(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'private' and (c.relname like 'console%' or c.relname in ('platform_audit', 'product_identity')) and c.relkind = 'r'
        and (not c.relrowsecurity or has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'select'))`);
    expect(r).toEqual([]);
  });
});

describe("signing in", () => {
  it("opens a session only after all three steps, in order", async () => {
    const ip = newIp();
    const d = await call<{ try: number; admin: string; password_hash: string; product_id: string }>("console_details_try", [admin.email.toUpperCase()], ip);
    expect(d).toMatchObject({ admin: admin.id, password_hash: HASH, product_id: expect.stringMatching(/^[A-Za-z0-9]{15}$/) });
    const t = token(), s = token();
    // The later steps do not open before the earlier ones.
    expect(await call("console_app_try", [t], ip)).toEqual({ gone: true });
    await call("console_details_done", [d.try, d.admin, t], ip);
    expect(await call("console_email_done", [t, sha("123456"), s], ip)).toEqual({ gone: true });
    const app = await call<{ try: number; last_step: number }>("console_app_try", [t], ip);
    expect(app.last_step).toBe(admin.step);
    expect(await call("console_app_done", [t, app.try, ++admin.step, null, sha("111111")], ip)).toEqual({ to: admin.email });
    expect(await call("console_session", [t], ip)).toBeNull();
    expect(await call("console_email_done", [t, sha("111111"), s], ip)).toEqual({ ok: true });
    expect(await call("console_session", [s], ip)).toMatchObject({ admin: admin.id, confirmed: true, backup_codes_left: 10 });
    expect(await log()).toEqual([{ admin_id: admin.id, action: "sign_in.done", detail: {}, ip, device: "Test browser" }]);
    // The same step cannot be used again, and neither can the emailed code.
    expect(await call("console_email_done", [t, sha("111111"), token()], ip)).toEqual({ gone: true });
  });

  it("a first screen judged once opens one sign-in, not two", async () => {
    const ip = newIp();
    const d = await call<{ try: number; admin: string }>("console_details_try", [admin.email], ip);
    await call("console_details_done", [d.try, d.admin, token()], ip);
    expect(await errorOf(call("console_details_done", [d.try, d.admin, token()], ip))).toBe("forbidden");
  });

  it("an authenticator code works once", async () => {
    const ip = newIp();
    const d = await call<{ try: number; admin: string }>("console_details_try", [admin.email], ip);
    const t = token();
    await call("console_details_done", [d.try, d.admin, t], ip);
    const app = await call<{ try: number }>("console_app_try", [t], ip);
    expect(await call("console_app_done", [t, app.try, admin.step, null, sha("1")], ip)).toBeNull();
    expect((await log())[0]).toMatchObject({ action: "sign_in.failed", detail: { step: "app" } });
    await forget();
  });

  it("three wrong emailed codes end that code, and a new one can be asked for", async () => {
    const ip = newIp();
    await sql(`delete from private.rate_limits`);
    const d = await call<{ try: number; admin: string }>("console_details_try", [admin.email], ip);
    const t = token();
    await call("console_details_done", [d.try, d.admin, t], ip);
    const app = await call<{ try: number }>("console_app_try", [t], ip);
    await call("console_app_done", [t, app.try, ++admin.step, null, sha("right")], ip);
    for (let i = 0; i < 3; i++) expect(await call("console_email_done", [t, sha("no"), token()], ip)).toEqual({ ok: false });
    expect(await call("console_email_done", [t, sha("right"), token()], ip)).toEqual({ ok: false });
    await forget();
    expect(await call("console_email_again", [t, sha("new")], ip)).toEqual({ to: admin.email });
    expect(await call("console_email_done", [t, sha("new"), token()], ip)).toEqual({ ok: true });
  });

  it("sends at most three codes in five minutes", async () => {
    await sql(`delete from private.rate_limits`);
    const ip = newIp();
    const d = await call<{ try: number; admin: string }>("console_details_try", [admin.email], ip);
    const t = token();
    await call("console_details_done", [d.try, d.admin, t], ip);
    const app = await call<{ try: number }>("console_app_try", [t], ip);
    await call("console_app_done", [t, app.try, ++admin.step, null, sha("1")], ip);
    const answers = [];
    for (let i = 0; i < 4; i++) answers.push(await call("console_email_again", [t, sha("1")], ip));
    expect(answers).toContainEqual({ wait: true, has_code: true });
    expect(answers.filter((a) => (a as { to?: string }).to).length).toBeLessThanOrEqual(3); // the clock's 5 minutes may turn during the test
  });

  it("a backup code stands in for the app, once, and is told by email", async () => {
    const use = async () => {
      const ip = newIp(), t = token();
      const d = await call<{ try: number; admin: string }>("console_details_try", [admin.email], ip);
      await call("console_details_done", [d.try, d.admin, t], ip);
      const app = await call<{ try: number }>("console_app_try", [t], ip);
      await sql(`delete from private.rate_limits`);
      return call("console_app_done", [t, app.try, null, sha(admin.backup[0]!), sha("1")], ip);
    };
    expect(await use()).toEqual({ to: admin.email });
    expect((await log())[0]).toMatchObject({ action: "backup_code.used", detail: { left: 9 } });
    expect(await use()).toBeNull();
    const mail = await call<{ to: string[]; notices: { kind: string }[] }>("console_mails_due", []);
    expect(mail.to).toEqual(expect.arrayContaining([admin.email, other.email]));
    expect(mail.notices.map((x) => x.kind)).toContain("backup_code_used");
    await forget();
  });

  it("a Super Admin of an organisation is nobody here", async () => {
    const email = (await sql(`select email from public.users where id = $1`, [org.adminId]))[0].email;
    expect(await call("console_details_try", [email], newIp())).toMatchObject({ admin: null, password_hash: null });
    await forget();
  });
});

describe("starting again and stepping on each other", () => {
  const toEmail = async (ip = newIp(), code = sha("654321")) => {
    const first = await call<{ try: number; admin: string }>("console_details_try", [admin.email], ip);
    const t = token();
    await call("console_details_done", [first.try, first.admin, t], ip);
    const app = await call<{ try: number }>("console_app_try", [t], ip);
    return { t, ip, done: await call<Record<string, unknown>>("console_app_done", [t, app.try, ++admin.step, null, code], ip) };
  };
  it("the last emailed code still works when no new one may be sent", async () => {
    await forget();
    await sql(`delete from private.rate_limits where bucket = $1`, [`console_code:${admin.id}`]);
    for (let i = 0; i < 3; i++) expect((await toEmail(newIp(), sha(`00000${i}`))).done).toEqual({ to: admin.email });
    const fourth = await toEmail();
    expect(fourth.done).toEqual({ wait: true, has_code: true });
    expect(await call("console_email_done", [fourth.t, sha("000002"), token()], fourth.ip)).toEqual({ ok: true });
    // That code is used up: the next start says to wait, not to use it.
    expect((await toEmail()).done).toEqual({ wait: true, has_code: false });
  });

  it("two at once wait for each other: the lock is never lost", async () => {
    await forget();
    const ip = newIp();
    const { t } = await (async () => { await sql(`delete from private.rate_limits where bucket = $1`, [`console_code:${admin.id}`]); return toEmail(ip); })();
    for (let i = 0; i < 4; i++) expect(await wrong(admin.email, newIp())).toBe("wrong");
    const two = new Client({ connectionString: process.env.QD_TEST_DATABASE_URL ?? "postgres://postgres@localhost:54329/qudesk_test" });
    await two.connect();
    try {
      const fifth = await call<{ try: number; admin: string }>("console_details_try", [admin.email], newIp());
      const [a, b] = await Promise.allSettled([call("console_details_done", [fifth.try, fifth.admin, null]), call("console_email_done", [t, sha("999999"), token()], ip, two)]);
      expect([a.status, b.status]).toEqual(["fulfilled", "fulfilled"]);
    } finally { await two.end(); }
    expect(await sql(`select count(*)::int n from private.console_locks where key like 'subject:%'`)).toEqual([{ n: 1 }]);
    await forget();
  });

  it("an address with capitals is the same Product Admin", async () => {
    await sql(`insert into public.platform_admins (user_id, full_name, email) values (gen_random_uuid(), 'Capital', 'Cap@Example.test')`);
    await sql(`select private.console_add_admin('cap@example.test', 'Capital Two')`);
    expect(await sql(`select full_name, email, active from public.platform_admins where lower(email) = 'cap@example.test'`)).toEqual([{ full_name: "Capital Two", email: "cap@example.test", active: true }]);
    await sql(`select private.console_remove_admin('cap@example.test')`);
  });
});

describe("five wrong tries", () => {
  it("lock the account for 30 minutes from every address, and email every Product Admin", async () => {
    await forget();
    await sql(`update private.console_notices set emailed_at = now() - interval '1 hour' where emailed_at is null or emailed_at > now() - interval '1 hour'`);
    for (let i = 0; i < 5; i++) expect(await wrong(other.email, newIp())).toBe("wrong");
    expect(await wrong(other.email, newIp())).toBe("locked");
    // Right details do not help either, and nobody else is locked.
    expect(await call("console_details_try", [other.email], newIp())).toEqual({ locked: true });
    expect(await wrong(admin.email, newIp())).toBe("wrong");
    const [lock] = await sql(`select extract(epoch from until - created_at)::int s from private.console_locks`);
    expect(lock.s).toBe(1800);
    const mail = await call<{ to: string[]; notices: { id: number; kind: string; detail: unknown }[] }>("console_mails_due", []);
    expect(mail.to).toEqual(expect.arrayContaining([admin.email, other.email]));
    expect(mail.notices.filter((x) => x.kind === "lock")).toEqual([expect.objectContaining({ detail: expect.objectContaining({ locked: ["account"] }) })]);
    await call("console_mails_sent", [mail.notices.map((x) => x.id)]);
    await sql(`update private.console_locks set until = now() - interval '1 second'`);
    await sql(`update private.console_tries set created_at = created_at - interval '31 minutes'`);
    expect(await call("console_details_try", [other.email], newIp())).toMatchObject({ admin: other.id });
  });

  it("lock an address that tries one unknown name after another", async () => {
    await forget();
    const ip = newIp();
    for (let i = 0; i < 5; i++) expect(await wrong(`nobody-${i}@example.test`, ip)).toBe("wrong");
    expect(await wrong("nobody-6@example.test", ip)).toBe("locked");
    expect(await call("console_details_try", [admin.email], ip)).toEqual({ locked: true });
    expect(await wrong("nobody-6@example.test", newIp())).toBe("wrong");
    // A second lock within 30 minutes waits for the next email, and is in it.
    const due = async () => (await call<{ notices: { kind: string }[] }>("console_mails_due", [])).notices.filter((x) => x.kind === "lock").length;
    expect(await due()).toBe(0);
    await sql(`update private.console_notices set emailed_at = emailed_at - interval '31 minutes' where emailed_at is not null`);
    expect(await due()).toBe(1);
  });

  it("count while they are still being judged: twenty at once are no way round", async () => {
    await forget();
    const ip = newIp();
    const clients = Array.from({ length: 20 }, () => new Client({ connectionString: process.env.QD_TEST_DATABASE_URL ?? "postgres://postgres@localhost:54329/qudesk_test" }));
    try {
      await Promise.all(clients.map((c) => c.connect()));
      const got = await Promise.all(clients.map((c) => call<{ locked?: boolean }>("console_details_try", ["x@example.test"], ip, c)));
      expect(got.filter((g) => !g.locked).length).toBe(5);
    } finally {
      await Promise.all(clients.map((c) => c.end()));
    }
    await forget();
  });

  it("right tries take nothing away from the count and add nothing to it", async () => {
    await forget();
    const ip = newIp();
    for (let i = 0; i < 4; i++) await wrong(admin.email, ip);
    await signIn(admin, ip);
    expect(await wrong(admin.email, ip)).toBe("wrong");
    expect(await wrong(admin.email, ip)).toBe("locked");
    await forget();
  });

  it("never write down what was typed", async () => {
    const all = JSON.stringify([await sql(`select * from private.platform_audit`), await sql(`select * from private.console_tries`), await sql(`select * from private.console_locks`), await sql(`select * from private.console_notices`)]);
    const id = (await sql(`select product_id from private.product_identity`))[0].product_id;
    expect(all).not.toContain(id);
    expect(all).not.toMatch(/nobody-|x@example|@example\.test/);
  });
});

describe("the session", () => {
  const age = (s: string, column: string, by: string) => sql(`update private.console_sessions set ${column} = ${column} - $2::interval where token_hash = $1`, [s, by]);

  it("ends after 30 minutes without use, 8 hours in any case, and at sign-out", async () => {
    const [a, b, c] = [await signIn(admin), await signIn(admin), await signIn(admin)];
    await age(a, "last_seen_at", "29 minutes");
    expect(await call("console_session", [a])).not.toBeNull();
    await age(a, "last_seen_at", "31 minutes");
    expect(await errorOf(call("console_activity", [a]))).toBe("console_signed_out");
    expect(await call("console_session", [a])).toBeNull();
    expect((await log())[0]).toMatchObject({ action: "session.ended", detail: { reason: "idle" } });
    await age(b, "created_at", "8 hours");
    expect(await call("console_session", [b])).toBeNull();
    await call("console_sign_out", [c]);
    expect(await call("console_session", [c])).toBeNull();
    expect((await log())[0]).toMatchObject({ action: "sign_out.done" });
  });

  it("changes nothing without a second step from the last 5 minutes", async () => {
    const s = await signIn(admin);
    await age(s, "confirmed_at", "6 minutes");
    expect(await call("console_session", [s])).toMatchObject({ confirmed: false });
    expect(await errorOf(call("console_new_backup_codes", [s, admin.backup.map(sha)]))).toBe("console_code_needed");
    const t = await call<{ try: number }>("console_confirm_try", [s]);
    expect(await call("console_confirm_done", [s, t.try, admin.step, null])).toBe(false); // used before
    const u = await call<{ try: number }>("console_confirm_try", [s]);
    expect(await call("console_confirm_done", [s, u.try, ++admin.step, null])).toBe(true);
    await call("console_new_backup_codes", [s, admin.backup.map(sha)]);
    await forget();
  });

  it("ends when five wrong codes are given inside it", async () => {
    const s = await signIn(admin);
    for (let i = 0; i < 5; i++) {
      const t = await call<{ try: number }>("console_confirm_try", [s], newIp());
      await call("console_confirm_done", [s, t.try, null, null], newIp());
    }
    expect(await call("console_session", [s])).toBeNull();
    await forget();
  });

  it("a new password ends the others", async () => {
    const [s, t] = [await signIn(admin), await signIn(admin)];
    await call("console_change_password", [s, HASH]);
    expect(await call("console_session", [t])).toBeNull();
    expect(await call("console_session", [s])).not.toBeNull();
  });
});

describe("Product Admins", () => {
  it("one can start another's sign-in again, never their own", async () => {
    const s = await signIn(admin), theirs = await signIn(other);
    expect(await errorOf(call("console_reset_admin", [s, admin.id, "Lost phone"]))).toBe("two_factor_not_own");
    expect(await errorOf(call("console_reset_admin", [s, other.id, "x"]))).toBe("reason_required");
    const code = await call<string>("console_reset_admin", [s, other.id, "Lost phone and codes"]);
    expect(code).toMatch(/^([A-HJ-NP-Z2-9]{5}-){3}[A-HJ-NP-Z2-9]{5}$/);
    expect(await call("console_session", [theirs])).toBeNull();
    expect(await call("console_details_try", [other.email], newIp())).toMatchObject({ admin: null });
    // The code opens the set-up for its own address only.
    expect(await call("console_set_up_open", [admin.email, code, token(), "sealed-authenticator-secret-x"], newIp())).toEqual({ ok: false });
    const t = token();
    expect(await call("console_set_up_open", [other.email, code.toLowerCase(), t, "sealed-authenticator-secret-x"], newIp())).toEqual({ ok: true });
    expect(await call("console_set_up_save", [t, HASH, 5, other.backup.map(sha)])).toMatch(/^[A-Za-z0-9]{15}$/);
    // Until the codes are said to be saved, nothing opens.
    expect(await call("console_details_try", [other.email], newIp())).toMatchObject({ admin: null });
    expect(await call("console_set_up_finish", [t])).toBe(true);
    other.step = 5;
    expect(await call("console_set_up_open", [other.email, code, token(), "sealed-authenticator-secret-x"], newIp())).toEqual({ ok: false });
    await signIn(other);
    await forget();
  });

  it("one who is removed is out at once", async () => {
    const third = await makeAdmin("third");
    const s = await signIn(third);
    await sql(`select private.console_remove_admin($1)`, [third.email]);
    expect(await call("console_session", [s])).toBeNull();
    expect(await call("console_details_try", [third.email], newIp())).toMatchObject({ admin: null });
    await forget();
  });

  it("the address of a person in an organisation cannot become one", async () => {
    const email = (await sql(`select email from public.users where id = $1`, [org.adminId]))[0].email;
    expect(await errorOf(sql(`select private.console_add_admin($1, 'X')`, [email]))).toBe("email_taken");
  });
});

describe("the console's log", () => {
  it("refuses change and removal, and the nightly check finds a row changed behind its back", async () => {
    const c = await db();
    for (const q of ["update private.platform_audit set ip = 'x'", "delete from private.platform_audit", "truncate private.platform_audit"]) expect(await errorOf(c.query(q))).toMatch(/append-only/);
    expect(await sql(`select * from private.platform_audit_breaks()`)).toEqual([]);
    await c.query("begin");
    try {
      await c.query("alter table private.platform_audit disable trigger user");
      await c.query(`update private.platform_audit set ip = '1.2.3.4' where seq = 2`);
      expect(await sql(`select * from private.platform_audit_breaks()`)).toEqual([{ seq: "2", reason: "hash" }]);
      expect((await sql(`select private.job_audit_check() n`))[0].n).toBe(1);
      expect((await sql(`select key from private.alarms where kind = 'audit_broken' and key like 'console:%'`)).length).toBe(1);
      await c.query(`delete from private.platform_audit where seq = (select max(seq) from private.platform_audit)`);
      expect((await sql(`select reason from private.platform_audit_breaks() order by seq`)).map((r) => r.reason)).toEqual(["hash", "end"]);
    } finally {
      await c.query("rollback");
    }
  });

  it("is read a page at a time, newest first", async () => {
    const s = await signIn(admin);
    const page = await call<{ seq: number }[]>("console_activity", [s]);
    expect(page.length).toBeGreaterThan(20);
    expect(page[0]!.seq).toBeGreaterThan(page[1]!.seq);
    expect((await call<{ seq: number }[]>("console_activity", [s, 5])).map((r) => r.seq)).toEqual([4, 3, 2, 1]);
  });
});
