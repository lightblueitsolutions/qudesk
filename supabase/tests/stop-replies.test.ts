/** A visitor replies STOP: nothing more is sent, and staff can see why (M9, D-0443). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, SERVER_SECRET, type Org } from "./helpers";

let org: Org;
let other: Org;
let desk: string;
let n = 0;

const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []): Promise<T[]> => (await (await db()).query(sql, args)).rows as T[];
const call = async <T>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const places = args.map((_, i) => `$${i + 1}`).join(", ");
  return (await asCommit(user, (c) => c.query(`select public.${fn}(${places}) r`, args))).rows[0].r as T;
};
const server = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const list = Object.keys(args).map((k, i) => `, ${k} := $${i + 2}`).join("");
  return (await as(null, (c) => c.query(`select public.${fn}(p_secret := $1${list}) r`, [SERVER_SECRET, ...Object.values(args)]), { role: "anon", commit: true })).rows[0].r as T;
};
const connection = async (o: Org, channel = "sms") => (await q<{ id: string }>(`select id from public.messaging_connections where entity_id = $1 and channel = $2`, [o.entityId, channel]))[0]!.id;
async function connect(o: Org, channel = "sms") {
  await call(o.adminId, "save_messaging_connection", [cid(), channel, "test", "x".repeat(40), "••••abcd", null]);
  await server("messaging_test_result", { p_entity: o.entityId, p_channel: channel, p_ok: true, p_error: null });
}
/** A visitor who agreed to messages at the desk. */
async function visitor(o: Org = org): Promise<{ id: string; phone: string }> {
  const phone = `+9198200${String(++n).padStart(5, "0")}`;
  const [c] = await q<{ id: string }>(`insert into public.contacts (entity_id, phone_e164) values ($1, $2) returning id`, [o.entityId, phone]);
  await q(`insert into public.consents (entity_id, contact_id, given, source, confirmed_at) values ($1, $2, true, 'desk', now() - interval '1 minute')`, [o.entityId, c!.id]);
  return { id: c!.id, phone };
}
const enqueue = async (v: { id: string }, kind = "token_issued") =>
  (await q<{ id: string | null }>(`select private.enqueue_message($1, $2, $3, $4, null, null, null, null, '{"position": 3}') id`, [org.entityId, org.locationId, kind, v.id]))[0]!.id;
const rows = (v: { id: string }) => q(`select kind, status, error, payload from public.outbox where contact_id = $1 order by created_at`, [v.id]);
const stop = async (numbers: string[], c?: string) => server<{ ok: boolean; stopped: number }>("messaging_reply", { p_connection: c ?? await connection(org), p_stops: numbers });

beforeAll(async () => {
  org = await makeOrg("stop");
  other = await makeOrg("stopother");
  desk = await makeUser(org, "front_desk");
  await connect(org);
  await connect(other);
  await call(org.adminId, "set_setting", [cid(), "organisation", null, "messages.channels", { token_issued: "sms", ready_for_pickup: "sms", booking_confirmation: "sms" }]);
});
afterAll(closeDb);

describe("a visitor replies STOP", () => {
  it("the message that waits is dropped at once, the next one is not sent, and the log says why", async () => {
    const v = await visitor();
    await enqueue(v);
    expect(await stop([v.phone.slice(1)])).toEqual({ ok: true, stopped: 1 });
    expect(await rows(v)).toEqual([{ kind: "token_issued", status: "dropped", error: "stopped", payload: {} }]);
    await enqueue(v, "ready_for_pickup");
    expect((await rows(v)).at(-1)).toMatchObject({ kind: "ready_for_pickup", status: "dropped", error: "stopped" });
    // Of this organisation: other tests leave messages of their own.
    expect((await server<{ entity_id: string }[]>("outbox_take", { p_limit: 100 })).filter((m) => m.entity_id === org.entityId)).toEqual([]);
    const log = await call<{ error: string }[]>(org.adminId, "outbox_log", [10]);
    expect(log.filter((r) => r.error === "stopped")).toHaveLength(2);
  });

  it("is written down once as a withdrawn consent, with no name and no number in the audit trail", async () => {
    const v = await visitor();
    await stop([v.phone]);
    expect(await stop([v.phone])).toEqual({ ok: true, stopped: 0 });
    expect(await q(`select given, source, confirmed_at is not null as at from public.consents where contact_id = $1 and source = 'reply'`, [v.id])).toEqual([{ given: false, source: "reply", at: true }]);
    const audit = await q<{ diff: object }>(`select diff from public.audit_logs where action = 'messaging.stop_received' and resource_id = $1`, [v.id]);
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain(v.phone.slice(-6));
  });

  it("a number written without its country code is the same visitor; an unknown number and another company's visitor are not touched", async () => {
    const [a, b] = [await visitor(), await visitor(other)];
    expect(await stop([a.phone.slice(3)])).toMatchObject({ stopped: 1 });
    expect(await stop([b.phone, "+919999999999", "", "abc"])).toMatchObject({ stopped: 0 });
    expect(await q(`select 1 from public.consents where contact_id = $1 and source = 'reply'`, [b.id])).toEqual([]);
  });

  it("the desk sees it when the number is typed, and a new yes at the desk opens messages again", async () => {
    const v = await visitor();
    const look = () => call<{ stopped_at: string | null }>(desk, "desk_contact_lookup", [org.locationId, v.phone]);
    expect((await look()).stopped_at).toBeNull();
    await stop([v.phone]);
    expect((await look()).stopped_at).toMatch(/^\d{4}-/);
    await q(`insert into public.consents (entity_id, contact_id, given, source, confirmed_at) values ($1, $2, true, 'desk', now())`, [org.entityId, v.id]);
    expect((await look()).stopped_at).toBeNull();
    await enqueue(v);
    expect((await rows(v)).at(-1)).toMatchObject({ status: "pending" });
  });

  it("nobody but the server can hand in a reply, and a connection that is gone takes none", async () => {
    expect(await errorOf(as(null, (c) => c.query(`select public.messaging_reply('wrong', gen_random_uuid(), '{}')`), { role: "anon" }))).toBe("forbidden");
    expect(await stop(["+919820099999"], cid())).toMatchObject({ ok: false });
  });
});

describe("the promise to read STOP", () => {
  const promised = async () => (await call<{ stop_works: boolean }>(desk, "desk_contact_lookup", [org.locationId, "+919820012345"])).stop_works;

  it("is made only after a reply has really arrived, on every connected channel", async () => {
    await q(`update public.messaging_connections set inbound_at = null where entity_id = $1`, [org.entityId]);
    expect(await promised()).toBe(false);
    await stop([]);
    expect(await promised()).toBe(true);
    await connect(org, "whatsapp");
    expect(await promised()).toBe(false);
    await stop([], await connection(org, "whatsapp"));
    expect(await promised()).toBe(true);
  });

  it("ends when the keys are replaced: the new account has not shown that it reads replies", async () => {
    await connect(org);
    expect(await promised()).toBe(false);
  });

  it("is not made without a connection", async () => {
    const bare = await makeOrg("stopbare");
    expect((await call<{ stop_works: boolean }>(bare.adminId, "desk_contact_lookup", [bare.locationId, "+919820012345"])).stop_works).toBe(false);
  });
});

describe("the booking link", () => {
  it("a tick by somebody who did not prove the number never undoes a STOP; a proven number does", async () => {
    const counts = async (v: { id: string }, proven: boolean) => (await q<{ r: boolean }>(`select private.link_consent_counts($1, $2, $3) r`, [org.entityId, v.id, proven]))[0]!.r;
    const [stopped, fresh] = [await visitor(), await visitor()];
    await stop([stopped.phone]);
    expect([await counts(stopped, false), await counts(stopped, true)]).toEqual([false, true]);
    expect(await counts(fresh, false)).toBe(true);
  });
});
