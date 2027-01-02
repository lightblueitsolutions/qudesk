/** Notices to the team (#91, #142, #194, #215; D-0445, D-0446): who gets which, by which way, and for how long. */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EVENTS } from "@/lib/notifications/events";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, SERVER_SECRET, type Org } from "./helpers";

let org: Org;
let n = 0;
const HASH = `$2b$10$${"a".repeat(53)}`;

const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []): Promise<T[]> => (await (await db()).query(sql, args)).rows as T[];
const call = async <T>(user: string, fn: string, args: unknown[] = []): Promise<T> => {
  const places = args.map((_, i) => `$${i + 1}`).join(", ");
  return (await asCommit(user, (c) => c.query(`select public.${fn}(${places}) r`, args))).rows[0].r as T;
};
const server = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const list = Object.keys(args).map((k, i) => `, ${k} := $${i + 2}`).join("");
  return (await as(null, (c) => c.query(`select public.${fn}(p_secret := $1${list}) r`, [SERVER_SECRET, ...Object.values(args)]), { role: "anon", commit: true })).rows[0].r as T;
};
const switches = (value: Record<string, unknown>, o = org) => call(o.adminId, "set_setting", [cid(), "organisation", null, "notifications.channels", value]);
async function connect(o: Org, channel: string) {
  await call(o.adminId, "save_messaging_connection", [cid(), channel, "test", "x".repeat(40), "••••abcd", null]);
  await server("messaging_test_result", { p_entity: o.entityId, p_channel: channel, p_ok: true, p_error: null });
}
/** Somebody whose address gets email: the made-up addresses of the other tests get none. */
async function person(role = "front_desk"): Promise<string> {
  const id = await makeUser(org, role);
  await q(`update public.users set email = $2, phone = $3 where id = $1`, [id, `p${++n}-${randomUUID().slice(0, 8)}@office.qudesk-tests.dev`, `+9197200${String(n).padStart(5, "0")}`]);
  return id;
}
interface Mail { id: string; to: string; kind: string; text: string; link: string | null }
const take = () => q<{ r: Mail[] }>(`select public.job_notice_mails() r`).then((r) => r[0]!.r);
const done = (sent: string[], failed: string[] = []) => q(`select public.job_notice_mails_done($1, $2)`, [sent, failed]);
const notices = (user: string) => q<{ kind: string; text: string; mailed: boolean }>(
  `select n.kind, n.body ->> 'text' as text, exists (select 1 from private.notice_mails m where m.notification_id = n.id) mailed from public.notifications n where user_id = $1 order by created_at`, [user]);
async function offline() {
  const [tv] = await q<{ id: string }>(`insert into public.displays (entity_id, location_id, name, secret_hash, paired_at, last_heartbeat_at) values ($1, $2, $3, $4, now() - interval '1 day', now() - interval '6 minutes') returning id`,
    [org.entityId, org.locationId, `Hall TV ${++n}`, randomUUID().replaceAll("-", "").repeat(2)]);
  await q(`select private.job_display_health()`);
  return tv!.id;
}

beforeAll(async () => { org = await makeOrg("notices"); });
afterAll(async () => {
  await q(`delete from public.outbox where entity_id = $1`, [org.entityId]);
  await closeDb();
});

describe("the list of events", () => {
  it("names every notice the database sends, and says the same about its email", async () => {
    const src = await q<{ prosrc: string }>(`select prosrc from pg_proc where pronamespace in ('public'::regnamespace, 'private'::regnamespace) and prosrc ~ 'private\\.notify'`);
    const sent = new Set(src.flatMap((r) => [...r.prosrc.matchAll(/private\.notify(?:_permission)?\([^;]*?'((?:users|security|display)\.[a-z_]+)'/g)].map((m) => m[1]!)));
    expect([...sent].sort()).toEqual(EVENTS.map((e) => e.key).sort());
    for (const e of EVENTS) expect((await q<{ r: boolean }>(`select private.notice_is_security($1) r`, [e.key]))[0]!.r, e.key).toBe(e.security);
  });
});

describe("security notices", () => {
  it("a changed password: the person hears of it in the app and by email, with every switch off", async () => {
    const p = await person();
    await call(p, "password_save", [SERVER_SECRET, HASH, true]);
    expect(await notices(p)).toEqual([{ kind: "security.password_changed", text: "Your password was changed.", mailed: true }]);
    await call(org.adminId, "set_user_password", [cid(), p, HASH, true, SERVER_SECRET]);
    expect((await notices(p))[1]).toMatchObject({ kind: "security.password_changed", text: "An administrator set a new password for you.", mailed: true });
  });

  it("the first password of a new colleague is no change", async () => {
    const p = await person();
    await q(`update public.users set status = 'invited' where id = $1`, [p]);
    await call(org.adminId, "set_user_password", [cid(), p, HASH, false, SERVER_SECRET]);
    expect(await notices(p)).toEqual([]);
  });

  it("a sign-in from a new device, but not the first one and not the same one again", async () => {
    const p = await person();
    const seen = (device: string, name = "Chrome on Windows") => server("auth_record_sign_in", { p_user_id: p, p_method: "password", p_ip: "198.51.100.7", p_user_agent: "x", p_device: device, p_device_name: name });
    const [a, b] = [randomUUID().repeat(2), randomUUID().repeat(2)];
    await seen(a); await seen(a);
    expect(await notices(p)).toEqual([]);
    await seen(b, "Safari on iPhone"); await seen(b); await seen(a);
    expect(await notices(p)).toEqual([{ kind: "security.new_device", text: "New sign-in from Safari on iPhone.", mailed: true }]);
    expect((await q(`select device_hash from private.known_devices where user_id = $1`, [p])).map((r) => r.device_hash)).not.toContain(a);
  });

  it("two-factor sign-in: the app, the switch, new backup codes and a used one", async () => {
    const p = await person();
    await server("auth_totp_enrol", { p_user_id: p, p_secret_enc: "s".repeat(40), p_step: 1 });
    await call(org.adminId, "set_user_two_factor", [cid(), p, true, false]);
    await call(org.adminId, "set_user_two_factor", [cid(), p, false, false]);
    expect((await notices(p)).filter((x) => x.kind === "security.two_factor_changed").map((x) => [x.text, x.mailed])).toEqual([
      ["An authenticator app was set up for your sign-in.", true],
      ["Two-factor sign-in was switched on for you by an administrator.", true],
      ["Two-factor sign-in was switched off for you by an administrator.", true],
    ]);
    const code = createHash("sha256").update("1234-5678").digest("hex");
    await call(org.adminId, "new_my_backup_codes", [cid(), [code, ...Array.from({ length: 9 }, (_, i) => createHash("sha256").update(String(i)).digest("hex"))]]);
    expect(await server("auth_backup_code_use", { p_user_id: org.adminId, p_code_hash: code, p_ip: "198.51.100.6" })).toBe(true);
    expect((await notices(org.adminId)).map((x) => x.text)).toEqual(expect.arrayContaining(["New backup codes were made for your sign-in. The old ones no longer work.", "A backup code was used to sign in."]));
  });

  it("a confirmed mobile, because sign-in codes can go there now", async () => {
    await connect(org, "sms");
    await call(org.adminId, "set_setting", [cid(), "organisation", null, "messages.channels", { staff_code: "sms" }]);
    const p = await person();
    const [u] = await q<{ email: string }>(`select email from public.users where id = $1`, [p]);
    const a = await server<{ request: string }>("auth_otp_request", { p_identifier: u!.email, p_purpose: "mobile", p_ip: "198.51.100.8", p_by: "mobile", p_password_ok: true });
    await server("auth_code_deliver", { p_user_id: p, p_code: "515151" });
    await server("auth_otp_result", { p_user_id: p, p_success: true, p_ip: "198.51.100.8", p_request: a.request, p_code: "515151" });
    expect(await notices(p)).toMatchObject([{ kind: "security.code_mobile", text: "Sign-in codes can now come to your mobile.", mailed: true }]);
  });
});

describe("the emails", () => {
  it("each goes out once, a failed one gets one more try, and nobody without a mailbox is on the list", async () => {
    await q(`delete from private.notice_mails`);
    const [a, b, none] = [await person(), await person(), await makeUser(org, "front_desk")];
    for (const p of [a, b, none]) await call(p, "password_save", [SERVER_SECRET, HASH, true]);
    const first = await take();
    expect(first.map((m) => m.kind)).toEqual(["security.password_changed", "security.password_changed"]);
    expect(first[0]!.to).toMatch(/@office\.qudesk-tests\.dev$/);
    expect(await take(), "taken by the first run").toEqual([]);
    await done([first[0]!.id], [first[1]!.id]);
    const again = await take();
    expect(again.map((m) => m.id)).toEqual([first[1]!.id]);
    await done([], [again[0]!.id]);
    expect(await take(), "two tries, not more").toEqual([]);
  });

  it("one whose sender stopped comes back after 5 minutes, and none is sent after a day", async () => {
    await q(`delete from private.notice_mails`);
    const p = await person();
    await call(p, "password_save", [SERVER_SECRET, HASH, true]);
    const [m] = await take();
    await q(`update private.notice_mails set taken_at = now() - interval '6 minutes'`);
    expect((await take()).map((x) => x.id)).toEqual([m!.id]);
    await q(`update private.notice_mails set taken_at = null, tries = 0`);
    await q(`update public.notifications set created_at = now() - interval '25 hours' where id = $1`, [m!.id]);
    expect(await take()).toEqual([]);
  });

  it("only the job may read them", async () => {
    for (const role of ["anon", "authenticated"] as const)
      expect(await errorOf(as(null, (c) => c.query(`select public.job_notice_mails()`), { role }))).toMatch(/permission denied/);
  });
});

describe("a TV that is offline", () => {
  it("always in the app; by email, SMS and WhatsApp only when that switch is on", async () => {
    const m = await person("branch_manager");
    await offline();
    const texts = () => q<{ channel: string }>(`select channel from public.outbox where kind = 'tv_offline' and user_id = $1 order by channel`, [m]);
    expect(await notices(m)).toMatchObject([{ kind: "display.offline", mailed: false }]);
    expect(await texts(), "SMS is connected, but its switch is off").toEqual([]);
    await connect(org, "whatsapp");
    await switches({ email: true, sms: true, whatsapp: true });
    await offline();
    expect((await notices(m))[1]).toMatchObject({ kind: "display.offline", mailed: true });
    expect(await texts()).toEqual([{ channel: "sms" }, { channel: "whatsapp" }]);
  });

  it("is not told by SMS any more when it is back before the message goes", async () => {
    const m = await person("branch_manager");
    const tv = await offline();
    await q(`update public.displays set last_heartbeat_at = now() where id = $1`, [tv]);
    await server("outbox_take", { p_limit: 100 });
    expect(await q(`select distinct status, error from public.outbox where user_id = $1 and payload = '{}'`, [m])).toEqual([{ status: "dropped", error: "no_longer_true" }]);
  });

  it("a switch for a channel without a connected account is refused, and so is anything else", async () => {
    const other = await makeOrg("bare");
    expect(await errorOf(switches({ sms: true }, other))).toMatch(/needs_connection/);
    expect(await errorOf(switches({ push: true }, other))).toMatch(/invalid_setting/);
    expect(await errorOf(switches({ email: "yes" }, other))).toMatch(/invalid_setting/);
    await switches({ email: true }, other);
  });

  it("is no longer a message to visitors with a channel of its own", async () => {
    expect(await errorOf(call(org.adminId, "set_setting", [cid(), "organisation", null, "messages.channels", { tv_offline: "sms" }]))).toMatch(/invalid_setting/);
  });
});

describe("how long and how many", () => {
  it("a notice is gone after 90 days, read or not", async () => {
    const p = await person();
    await call(p, "password_save", [SERVER_SECRET, HASH, true]);
    await call(p, "password_save", [SERVER_SECRET, HASH, true]);
    await q(`update public.notifications set expires_at = now() - interval '1 minute' where id = (select id from public.notifications where user_id = $1 limit 1)`, [p]);
    await q(`select private.job_retention()`);
    expect(await notices(p)).toHaveLength(1);
  });

  it("50 staff emails within a day raise one alarm, 49 none", async () => {
    await q(`delete from private.staff_emails`);
    for (let i = 0; i < 49; i++) await server("staff_email_sent");
    const alarm = () => q<{ detail: { count: number } }>(`select detail from private.alarms where kind = 'staff_emails' and cleared_at is null`);
    await q(`select public.job_watch(true)`);
    expect(await alarm()).toEqual([]);
    await server("staff_email_sent");
    await q(`select public.job_watch(true)`);
    expect(await alarm()).toEqual([{ detail: { count: 50 } }]);
    await q(`update private.staff_emails set sent_at = now() - interval '25 hours'`);
    await q(`select public.job_watch(true)`);
    expect(await alarm()).toEqual([]);
  });
});

