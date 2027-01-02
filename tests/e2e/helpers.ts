import { createHash, randomBytes } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";

/** Signs in with username and password. Accounts that need a second step read the code from the local mailbox. */
export async function signIn(page: Page, username: string, email?: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Username, email or mobile number").fill(username);
  const since = Date.now();
  await page.getByLabel("Password", { exact: true }).fill(E2E.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const code = page.getByLabel("6-digit code");
  await expect(page.getByRole("heading", { name: "Enter the OTP" }).or(page.locator("[data-signed-in]")).first()).toBeVisible().catch(() => null);
  if (await code.isVisible().catch(() => false)) {
    if (!email) throw new Error(`${username} needs a code but no email was given`);
    await code.fill(await latestCode(email, since));
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/sign-in"));
}

/** The newest 6-digit code mailed to the address after the given time. */
export async function latestCode(email: string, since: number): Promise<string> {
  for (let i = 0; i < 30; i++) {
    const r = await fetch(`${E2E.mailpitUrl}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}&limit=5`);
    const j = (await r.json()) as { messages?: { ID: string; Created: string }[] };
    const m = (j.messages ?? []).find((x) => new Date(x.Created).getTime() >= since - 2000);
    if (m) {
      const body = (await (await fetch(`${E2E.mailpitUrl}/api/v1/message/${m.ID}`)).json()) as { Text?: string; HTML?: string };
      const found = `${body.Text ?? ""} ${body.HTML ?? ""}`.match(/\b(\d{6})\b/);
      if (found) return found[1]!;
    }
    await new Promise((res) => setTimeout(res, 500));
  }
  throw new Error(`no code mailed to ${email}`);
}

/**
 * The local stack cannot mail the second-factor code (D-0099), so this test trusts its own
 * browser for the demo super admin first, exactly as a passed code would (auth_trust_device).
 * It also leaves one backup code, or the sign-in would stop at My profile to make them (D-0257).
 */
export async function trustThisBrowser(email: string): Promise<string> {
  const device = randomBytes(32).toString("base64url");
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try {
    await c.query(
      `insert into private.trusted_devices (user_id, device_hash, expires_at)
       select id, encode(extensions.digest($2::text, 'sha256'), 'hex'), now() + interval '1 hour' from public.users where email = $1`,
      [email, device]);
    await c.query(
      `insert into private.backup_codes (user_id, code_hash) select u.id, encode(extensions.digest($2::text, 'sha256'), 'hex') from public.users u
       where u.email = $1 and not exists (select 1 from private.backup_codes b where b.user_id = u.id and b.used_at is null)`, [email, device]);
  } finally {
    await c.end();
  }
  return device;
}

/**
 * The demo centre has one {location}, and comparing needs two (D-0329): gives it a second one while `run` is busy, and
 * marks that one inactive afterwards. The tests run one after the other, so no other test sees it.
 */
export async function withSecondLocation<T>(run: () => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try {
    const { rows } = await c.query(
      `insert into public.locations (entity_id, name, location_code, time_zone) select e.id, 'Second Service Centre', 'E2E' || (select count(*) from public.locations), l.time_zone
       from public.entities e join public.locations l on l.entity_id = e.id where e.slug = 'demo' order by l.created_at limit 1 returning id`);
    try { return await run(); } finally {
      await c.query(`update public.locations set deleted_at = now() where id = $1`, [rows[0].id]);
    }
  } finally {
    await c.end();
  }
}

/** Runs one database function as a person of the demo centre, with a session of its own, recorded like a sign-in through QuDesk (D-0280). */
export async function asDemo<T = unknown>(username: string, sql: string, args: unknown[]): Promise<T> {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try {
    await c.query("begin");
    const u = (await c.query(`select id from public.users where username = $1 limit 1`, [username])).rows[0].id;
    const session = (await c.query(`insert into auth.sessions (id, user_id) values (gen_random_uuid(), $1) returning id`, [u])).rows[0].id;
    await c.query(`insert into private.app_sessions (id, entity_id, user_id, sign_in_complete, second_step_at, second_step_by) select $1, entity_id, id, true, now(), 'app' from public.users where id = $2`, [session, u]);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: u, role: "authenticated", session_id: session })]);
    await c.query("set local role authenticated");
    const r = await c.query(sql, args);
    await c.query("commit");
    return r.rows[0]?.r as T;
  } finally {
    await c.end();
  }
}

/** Asks the local database, for what no page shows. */
export async function query<T = Record<string, unknown>>(text: string, args: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try { return (await c.query(text, args)).rows as T[]; } finally { await c.end(); }
}

/**
 * The local stack mails a link, not the code (D-0099); the code is found from the hash Auth keeps.
 * The sign-in page answers first and has the code sent after that, so the hash can come a moment later than the page.
 */
export async function codeFromAuth(email: string): Promise<string> {
  const read = async () => (await query<{ hash: string }>("select replace(recovery_token, 'pkce_', '') hash from auth.users where email = $1", [email]))[0];
  let kept = await read();
  for (const end = Date.now() + 15_000; !kept?.hash && Date.now() < end; kept = await read()) await new Promise((r) => setTimeout(r, 200));
  for (let i = 0; i < 1_000_000; i++) {
    const code = String(i).padStart(6, "0");
    if (createHash("sha224").update(email + code).digest("hex") === kept?.hash) return code;
  }
  throw new Error(`Auth made no code for ${email}`);
}

/** Connects the pretend SMS company on the open page Settings, Messaging. */
export async function connectPretendSms(page: Page) {
  const card = page.locator("details", { has: page.getByText("SMS", { exact: true }) });
  await card.locator("summary").click();
  await card.getByLabel("Account type").selectOption("test");
  await card.getByLabel("Test token").fill("pretend");
  await card.locator("input[name=test_to]").fill("9810000001");
  await card.getByRole("button", { name: "Save and test" }).click();
  await expect(page.getByText("Connected", { exact: true }).first()).toBeVisible();
}
