import { createHash } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { Client } from "pg";
import { hotp, stepAt } from "../../lib/auth/totp";
import { E2E } from "./env";
import { trustThisBrowser } from "./helpers";

/**
 * A Super Admin always gives a second step on a new computer, once every 30 days (D-0257).
 * The demo's address can receive no mail, so its Super Admin sets up the authenticator app;
 * with an address that can, an emailed code does.
 */
const EMAIL = "demo-owner@example.invalid";
const REAL = "demo-owner@demo.qudesk.in";

async function sql<T = Record<string, unknown>>(q: string, args: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try { return (await c.query(q, args)).rows as T[]; } finally { await c.end(); }
}
const forget = async () => {
  for (const table of ["user_totp", "backup_codes", "trusted_devices", "login_attempts"]) {
    await sql(`delete from private.${table} where user_id = (select id from public.users where username = 'demo')`);
  }
};
const setEmail = async (email: string) => {
  await sql(`update auth.users set email = $1 where id = (select id from public.users where username = 'demo')`, [email]);
  await sql(`update public.users set email = $1 where username = 'demo'`, [email]);
};

async function password(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto("/sign-in");
  await page.getByLabel("Username, email or mobile number").fill("demo");
  await page.getByLabel("Password", { exact: true }).fill(E2E.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  return page;
}
async function typeCode(page: Page, code: string) {
  for (let i = 0; i < 6; i++) await page.getByLabel(`Digit ${i + 1}`).fill(code[i]!);
}
/** The local stack mails a link, not the code (D-0099); the code is found from the hash Auth keeps. */
async function codeSentTo(email: string): Promise<string> {
  const [kept] = await sql<{ hash: string }>("select replace(recovery_token, 'pkce_', '') hash from auth.users where email = $1", [email]);
  for (let i = 0; i < 1_000_000; i++) {
    const c = String(i).padStart(6, "0");
    if (createHash("sha224").update(email + c).digest("hex") === kept?.hash) return c;
  }
  throw new Error(`Auth made no code for ${email}`);
}
const inside = (page: Page) => page.waitForURL((u) => !u.pathname.startsWith("/sign-in"));

test.beforeEach(forget);
test.afterEach(async () => {
  await setEmail(EMAIL);
  await forget();
  await sql(`update auth.users set encrypted_password = extensions.crypt($1, extensions.gen_salt('bf')) where email = $2`, [E2E.password, EMAIL]);
});

test("app and backup codes: asked on every new computer, and once only on the same one", async ({ browser }) => {
  test.setTimeout(120_000);
  // 1. No app yet: set it up after the password, then make the backup codes.
  const own = await browser.newContext();
  const first = await password(own);
  await expect(first.getByRole("heading", { name: "Set up your authenticator app" })).toBeVisible();
  const key = (await first.locator("p:has-text('Key:') span.font-mono").innerText()).replace(/\s/g, "");
  await typeCode(first, hotp(key, stepAt(Date.now())));
  await first.getByRole("button", { name: "Turn on and sign in" }).click();
  await first.waitForURL(/\/profile/);
  await expect(first.getByText("You have no backup codes.")).toBeVisible();
  await first.getByRole("button", { name: "Make new backup codes" }).click();
  const list = first.getByTestId("backup-codes").locator("li");
  await expect(list).toHaveCount(10);
  const codes = await list.allInnerTexts();

  // 2. The same computer again: the password is enough for 30 days.
  await own.clearCookies({ name: /^(sb-|qd_seen)/ });
  const again = await password(own);
  await inside(again);
  expect(new URL(again.url()).pathname).not.toBe("/profile");
  await own.close();

  // 3. A new computer: the password opens nothing. A wrong code is refused, a backup code works once.
  const other = await browser.newContext();
  const page = await password(other);
  await expect(page.getByRole("heading", { name: "Enter the code from your authenticator app" })).toBeVisible();
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in/);
  await page.close();
  const retry = await password(other);
  await expect(retry.getByRole("button", { name: "Email me a code instead" })).toHaveCount(0);
  await retry.getByRole("button", { name: "Use a backup code" }).click();
  await retry.getByLabel("Backup code").fill("aaaaaaaaaa");
  await retry.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(retry.locator(".qd-signin__error")).toContainText("not right");
  await retry.getByLabel("Backup code").fill(codes[0]!);
  await retry.getByRole("button", { name: "Sign in", exact: true }).click();
  await inside(retry);
  await other.close();
  const [left] = await sql<{ n: number }>("select count(*)::int n from private.backup_codes where used_at is null and user_id = (select id from public.users where username = 'demo')");
  expect(left?.n).toBe(9);
});

test("an emailed code after the password, where the address can receive mail", async ({ browser }) => {
  await setEmail(REAL);
  const context = await browser.newContext();
  const page = await password(context);
  await expect(page.getByRole("heading", { name: "Enter the OTP" })).toBeVisible();
  const code = await codeSentTo(REAL);
  await typeCode(page, code === "000000" ? "000001" : "000000");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(".qd-signin__error")).toContainText("not right");
  await typeCode(page, code);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/profile/); // no backup codes yet
  await page.getByRole("button", { name: "Make new backup codes" }).click();
  const list = page.getByTestId("backup-codes").locator("li");
  await expect(list).toHaveCount(10);
  const spare = await list.first().innerText();
  await context.close();

  // The next new computer: a backup code opens the account in place of the emailed one.
  const other = await browser.newContext();
  const next = await password(other);
  await next.getByRole("button", { name: "Use a backup code" }).click();
  await next.getByLabel("Backup code").fill(spare);
  await next.getByRole("button", { name: "Sign in", exact: true }).click();
  await inside(next);
  await other.close();
});

test("a fresh emailed code of someone signed in: a wrong one is refused, the right one offers the Super Admin role", async ({ browser }) => {
  await setEmail(REAL);
  const context = await browser.newContext();
  await context.addCookies([{ name: "qd_device", value: await trustThisBrowser(REAL), url: E2E.appUrl }]);
  const page = await password(context);
  await inside(page);
  await page.goto("/settings/users");
  await page.getByRole("row").filter({ hasText: "Imran Shaikh" }).getByRole("button", { name: "Edit" }).click();
  const sheet = page.locator("dialog[open]");
  await sheet.getByRole("list", { name: "Steps" }).getByRole("button", { name: /Sign-in/ }).click();
  const handover = sheet.getByTestId("super-admin-handover");
  await handover.getByRole("button", { name: "Start" }).click();
  await handover.getByRole("button", { name: "Email me a code" }).click();
  await expect(handover.getByLabel(/Code sent to/)).toBeVisible();
  const code = await codeSentTo(REAL);
  const offers = async () => (await sql<{ n: number }>("select count(*)::int n from private.super_admin_handovers where accepted_at is null and cancelled_at is null"))[0]!.n;
  try {
    await handover.getByLabel(/Code sent to/).fill(code === "000000" ? "000001" : "000000");
    await handover.getByRole("button", { name: "Confirm" }).click();
    await expect(handover.getByText("That code is not right.")).toBeVisible();
    expect(await offers()).toBe(0);
    await handover.getByLabel(/Code sent to/).fill(code);
    await handover.getByRole("button", { name: "Confirm" }).click();
    await expect(handover.getByText("Offer sent.")).toBeVisible();
    expect(await offers()).toBe(1);
  } finally {
    await sql("delete from private.super_admin_handovers where from_user = (select id from public.users where username = 'demo')");
    await sql("delete from public.notifications where user_id = (select id from public.users where username = 'demo-imran') and kind = 'users.super_admin_offered'");
    await context.close();
  }
});

test("a new password is saved only by someone who passed the second step", async ({ browser }) => {
  // Straight at Supabase Auth with the password alone: signed in there, but the new password is refused.
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
  const auth = (path: string, method: string, body: object, token?: string) => fetch(`${E2E.supabaseUrl}/auth/v1/${path}`, {
    method, body: JSON.stringify(body), headers: { apikey: key, "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  const signedIn = await auth("token?grant_type=password", "POST", { email: EMAIL, password: E2E.password });
  expect(signedIn.status).toBe(200);
  const { access_token } = await signedIn.json() as { access_token: string };
  const other = `${E2E.password}-2`;
  expect((await auth("user", "PUT", { password: other }, access_token)).ok).toBe(false);
  expect((await auth("token?grant_type=password", "POST", { email: EMAIL, password: other })).ok).toBe(false);

  // Through the app, after the second step, it is saved.
  const context = await browser.newContext();
  const page = await password(context);
  const typed = (await page.locator("p:has-text('Key:') span.font-mono").innerText()).replace(/\s/g, "");
  await typeCode(page, hotp(typed, stepAt(Date.now())));
  await page.getByRole("button", { name: "Turn on and sign in" }).click();
  await inside(page);
  for (const [current, next] of [[E2E.password, other], [other, E2E.password]] as const) {
    await page.goto("/set-password");
    await page.locator('input[name="current"]').fill(current);
    await page.getByLabel("New password").fill(next);
    await page.getByLabel("Type it again").fill(next);
    await page.getByRole("button", { name: "Save and continue" }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/set-password"));
    expect((await auth("token?grant_type=password", "POST", { email: EMAIL, password: next })).status).toBe(200);
  }
  await context.close();
});
