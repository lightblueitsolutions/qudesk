/** v6.1 §5.7 in the database (D-0219): a password alone no longer opens a session. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asClaims, closeDb, db, errorOf, makeOrg, makeUser, SERVER_SECRET, type Org } from "./helpers";

let org: Org;
let guarded: string; // two-factor applies (role Mandatory)
let plain: string; // two-factor does not apply

beforeAll(async () => {
  org = await makeOrg("tfgate");
  guarded = await makeUser(org, "front_desk");
  plain = await makeUser(org, "provider");
  await (await db()).query(`update public.roles set two_factor = 'mandatory' where id = (select role_id from public.users where id = $1)`, [guarded]);
});
afterAll(closeDb);

async function rawSession(user: string): Promise<string> {
  const id = randomUUID();
  await (await db()).query(`insert into auth.sessions (id, user_id) values ($1, $2)`, [id, user]);
  return id;
}
const entityOf = (sub: string, session: string) =>
  asClaims({ sub, session_id: session }, async (c) => (await c.query(`select private.current_entity_id() as e`)).rows[0].e as string | null);
const check = (session: string, user: string) =>
  as(null, async (c) => (await c.query(`select public.auth_session_check($1, $2, $3) as r`, [SERVER_SECRET, session, user])).rows[0].r as string, { commit: true });
const complete = (session: string, user: string, secret = SERVER_SECRET) =>
  as(null, async (c) => (await c.query(`select public.auth_session_complete($1, $2, $3, 'ua', '10.0.0.1', null) as r`, [secret, session, user])).rows[0].r as boolean, { commit: true });

describe("two-factor session gate", () => {
  it("refuses a session that skipped the second step, for reads and writes", async () => {
    const s = await rawSession(guarded);
    expect(await entityOf(guarded, s)).toBeNull();
    expect(await errorOf(asClaims({ sub: guarded, session_id: s }, (c) => c.query(`select public.my_sessions()`)))).toBe("session_ended");
    const rows = await asClaims({ sub: guarded, session_id: s }, async (c) => (await c.query(`select count(*)::int n from public.locations`)).rows[0].n as number);
    expect(rows).toBe(0);
  });

  it("the proxy does not adopt it either", async () => {
    const s = await rawSession(guarded);
    expect(await check(s, guarded)).toBe("revoked");
    expect((await (await db()).query(`select 1 from private.app_sessions where id = $1`, [s])).rowCount).toBe(0);
  });

  it("accepts it once the app's server marks the sign-in complete", async () => {
    const s = await rawSession(guarded);
    expect(await complete(s, guarded)).toBe(true);
    expect(await entityOf(guarded, s)).toBe(org.entityId);
    expect(await check(s, guarded)).toBe("ok");
  });

  it("only the server may mark a sign-in complete, and only for the session's own user", async () => {
    const s = await rawSession(guarded);
    expect(await errorOf(complete(s, guarded, "wrong"))).toBe("forbidden");
    expect(await complete(s, plain)).toBe(false);
    expect(await entityOf(guarded, s)).toBeNull();
  });

  it("holds everyone to it, also where two-factor does not apply (D-0280)", async () => {
    const s = await rawSession(plain);
    expect(await entityOf(plain, s)).toBeNull();
    expect(await check(s, plain)).toBe("revoked");
    await complete(s, plain);
    expect(await entityOf(plain, s)).toBe(org.entityId);
    expect(await check(s, plain)).toBe("ok");
  });

  it("refuses reads from a signed-out session", async () => {
    const s = await rawSession(plain);
    await complete(s, plain);
    await (await db()).query(`update private.app_sessions set revoked_at = now(), revoked_reason = 'own' where id = $1`, [s]);
    expect(await entityOf(plain, s)).toBeNull();
  });
});
