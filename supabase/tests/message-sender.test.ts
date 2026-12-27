/** The sender of automatic messages: once a minute, never twice, nothing kept once it is sent (M9). */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, SERVER_SECRET, type Org } from "./helpers";

let org: Org;
let contact: string;

const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []): Promise<T[]> => (await (await db()).query(sql, args)).rows as T[];
/** The way the app's server calls: as anon, with the secret, arguments by name. */
const server = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const names = Object.keys(args);
  const list = names.map((n, i) => `, ${n} := $${i + 2}`).join("");
  return (await as(null, (c) => c.query(`select public.${fn}(p_secret := $1${list}) r`, [SERVER_SECRET, ...Object.values(args)]), { role: "anon", commit: true })).rows[0].r as T;
};
interface Taken { id: string; attempt: number; kind: string; to: string }
const take = (limit = 100) => server<Taken[]>("outbox_take", { p_limit: limit });
const done = (t: Taken, over: Record<string, unknown> = {}) =>
  server("outbox_done", { p_id: t.id, p_ok: true, p_provider_message_id: "pm", p_error: null, p_attempt: t.attempt, ...over });
const row = async (id: string) => (await q<Record<string, unknown>>(`select status, attempts, error, payload, provider_message_id, send_after > now() as later from public.outbox where id = $1`, [id]))[0]!;

async function queue(over: { kind?: string; payload?: object; ago?: string } = {}): Promise<string> {
  return (await q<{ id: string }>(
    `insert into public.outbox (entity_id, location_id, kind, channel, contact_id, payload, created_at, send_after)
     values ($1, $2, $3, 'sms', $4, $5, now() - $6::interval, now() - $6::interval) returning id`,
    [org.entityId, org.locationId, over.kind ?? "token_issued", contact, over.payload ?? {}, over.ago ?? "0"]))[0]!.id;
}
/** The server stopped after it took this message: nothing was heard of it since. */
async function silentFor(id: string, minutes: number) {
  await q(`alter table public.outbox disable trigger outbox_updated_at`);
  await q(`update public.outbox set updated_at = now() - make_interval(mins => $2) where id = $1`, [id, minutes]);
  await q(`alter table public.outbox enable trigger outbox_updated_at`);
}

beforeAll(async () => {
  org = await makeOrg("sender");
  await asCommit(org.adminId, (c) => c.query(`select public.save_messaging_connection($1, 'sms', 'test', $2, '••••abcd', null)`, [cid(), "x".repeat(40)]));
  await server("messaging_test_result", { p_entity: org.entityId, p_channel: "sms", p_ok: true, p_error: null });
  contact = (await q<{ id: string }>(`insert into public.contacts (entity_id, phone_e164) values ($1, '+919810099001') returning id`, [org.entityId]))[0]!.id;
  await q(`insert into public.consents (entity_id, contact_id, given, source, confirmed_at) values ($1, $2, true, 'desk', now())`, [org.entityId, contact]);
});
beforeEach(() => q(`delete from public.outbox`));
afterAll(closeDb);

describe("sent once, never twice", () => {
  it("two senders at the same moment never take the same message", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push(await queue());
    const { Client } = await import("pg");
    const other = new Client({ connectionString: process.env.QD_TEST_DATABASE_URL });
    await other.connect();
    try {
      await other.query("begin");
      const first = (await other.query(`select public.outbox_take($1, 3) r`, [SERVER_SECRET])).rows[0].r as Taken[];
      const second = await take();
      await other.query("commit");
      expect(first).toHaveLength(3);
      expect(second).toHaveLength(3);
      expect(new Set([...first, ...second].map((t) => t.id))).toEqual(new Set(ids));
      expect(await take()).toEqual([]);
    } finally { await other.end(); }
  });

  it("a message whose sender stopped returns to the line after 5 minutes, not before", async () => {
    const id = await queue();
    expect((await take())[0]!.attempt).toBe(1);
    await silentFor(id, 4);
    expect(await take()).toEqual([]);
    await silentFor(id, 6);
    expect(await take()).toMatchObject([{ id, attempt: 2 }]);
  });

  it("gives up on a message that stopped the sender three times", async () => {
    const id = await queue();
    for (let i = 0; i < 3; i++) { expect(await take()).toHaveLength(1); await silentFor(id, 6); }
    expect(await take()).toEqual([]);
    expect(await row(id)).toMatchObject({ status: "failed", error: "sender_stopped", attempts: 3 });
  });

  it("a late answer still counts: sent stays sent, and a late failure does not touch the newer try", async () => {
    const id = await queue();
    const [first] = await take();
    await silentFor(id, 6);
    const [second] = await take();
    await done(first!, { p_ok: false, p_provider_message_id: null, p_error: "timeout" });
    expect(await row(id)).toMatchObject({ status: "sending", attempts: 2 });
    await done(first!);
    expect(await row(id)).toMatchObject({ status: "sent" });
    await done(second!, { p_ok: false, p_provider_message_id: null, p_error: "timeout" });
    expect(await row(id)).toMatchObject({ status: "sent", error: null });
  });

  it("the page of the version before this one can still report: no attempt, no word about trying again", async () => {
    const id = await queue();
    await take();
    await server("outbox_done", { p_id: id, p_ok: false, p_provider_message_id: null, p_error: "msg91_500" });
    expect(await row(id)).toMatchObject({ status: "pending", later: true, error: "msg91_500" });
  });
});

describe("a message that can never succeed", () => {
  it("is not tried again", async () => {
    const id = await queue();
    const [t] = await take();
    await done(t!, { p_ok: false, p_provider_message_id: null, p_error: "whatsapp_400", p_retry: false });
    expect(await row(id)).toMatchObject({ status: "failed", attempts: 1, error: "whatsapp_400" });
  });

  it("one that cannot be read is failed alone, and the others go out", async () => {
    const bad = await queue({ kind: "tv_offline", payload: { display_id: "not-an-id" } });
    const good = await queue();
    expect((await take()).map((t) => t.id)).toEqual([good]);
    expect(await row(bad)).toMatchObject({ status: "failed", error: "unreadable" });
  });
});

describe("the content leaves the row", () => {
  it("once it is sent, given up or dropped", async () => {
    const content = { phone: "+919810099002", code: "123456", position: 3 };
    const [sent, failed] = [await queue({ payload: content }), await queue({ payload: content })];
    const taken = await take();
    await done(taken.find((t) => t.id === sent)!);
    await done(taken.find((t) => t.id === failed)!, { p_ok: false, p_provider_message_id: null, p_error: "x", p_retry: false });
    const old = await queue({ payload: content, ago: "25 hours" });
    await take();
    expect(await row(sent)).toMatchObject({ status: "sent", payload: {} });
    expect(await row(failed)).toMatchObject({ status: "failed", payload: {} });
    expect(await row(old)).toMatchObject({ status: "dropped", error: "expired", payload: {} });
  });

  it("but stays while it waits for another try", async () => {
    const id = await queue({ payload: { position: 3 } });
    await done((await take())[0]!, { p_ok: false, p_provider_message_id: null, p_error: "msg91_500", p_retry: true });
    expect(await row(id)).toMatchObject({ status: "pending", payload: { position: 3 } });
  });
});

describe("a message that is too late to be true", () => {
  it("a one-time code after 10 minutes and a place in the line after 30 are not sent; a booking still is", async () => {
    const [code, away, token] = [await queue({ kind: "link_code", ago: "11 minutes" }), await queue({ kind: "places_away", ago: "31 minutes" }), await queue({ ago: "31 minutes" })];
    expect((await take()).map((t) => t.id)).toEqual([token]);
    expect(await row(code)).toMatchObject({ status: "dropped", error: "expired" });
    expect(await row(away)).toMatchObject({ status: "dropped", error: "expired" });
  });

  it("a one-time code goes before a long line of other messages", async () => {
    for (let i = 0; i < 3; i++) await queue({ ago: "5 minutes" });
    const code = await queue({ kind: "link_code" });
    expect((await take(1)).map((t) => t.id)).toEqual([code]);
  });
});

describe("the database asks the app to send", () => {
  /** A stand-in for the add-on and the vault, inside a transaction that is rolled back. */
  async function kicked(args: string, url: string | null, before: () => Promise<unknown> = () => queue()): Promise<{ url: string; headers: Record<string, string> }[]> {
    await before();
    const c = await db();
    await c.query("begin");
    try {
      await c.query(`create schema if not exists net; create schema if not exists vault; create table net.asked (url text, headers jsonb);
        create table vault.decrypted_secrets (name text, decrypted_secret text); insert into vault.decrypted_secrets values ('qudesk_job_kick', repeat('a', 64));
        create function net.http_post(${args}) returns bigint language sql as $$ insert into net.asked values (url, headers); select 1::bigint $$;`);
      if (url) await c.query(`insert into private.app_config (key, value) values ('app_url', $1) on conflict (key) do update set value = excluded.value`, [url]);
      await c.query(`select private.job_minute()`);
      return (await c.query(`select url, headers from net.asked`)).rows;
    } finally { await c.query("rollback"); }
  }
  const TODAY = `url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000`;

  it("at the app's own address, with its token", async () => {
    expect(await kicked(TODAY, "https://app.example.test/")).toEqual([{ url: "https://app.example.test/api/jobs/outbox", headers: { "Content-Type": "application/json", "x-qudesk-job": "a".repeat(64) } }]);
  });
  it("also with the longer argument list of the add-on's version 1.0", async () => {
    expect(await kicked(`${TODAY}, rolename text default null`, "https://app.example.test")).toHaveLength(1);
  });
  it("also when only a message of a stopped sender waits", async () => {
    expect(await kicked(TODAY, "https://app.example.test", async () => { const id = await queue(); await take(); await silentFor(id, 6); })).toHaveLength(1);
  });
  it("not without an address, and not when nothing is due", async () => {
    expect(await kicked(TODAY, null)).toEqual([]);
    await q(`delete from public.outbox`);
    expect(await kicked(TODAY, "https://app.example.test", async () => {})).toEqual([]);
  });

  it("the app's own job gives its address, https and a host only; nobody else can", async () => {
    const give = (url: string, role: "service_role" | "authenticated" = "service_role") => errorOf(as(null, (c) => c.query(`select public.job_address($1)`, [url]), { role, commit: true }));
    const address = async () => (await q<{ value: string }>(`select value from private.app_config where key = 'app_url'`))[0]?.value;
    expect(await give("https://app.example.test")).toBe("no error");
    for (const bad of ["http://app.example.test", "https://app.example.test/path", "https://user@app.example.test", "javascript:x", ""]) expect(await give(bad)).toBe("invalid_value");
    expect(await give("https://evil.example.test", "authenticated")).toMatch(/permission denied/);
    expect(await address()).toBe("https://app.example.test");
    await q(`delete from private.app_config where key = 'app_url'`);
  });
});
