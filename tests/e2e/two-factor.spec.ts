import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { base32Decode, base32Encode, hotp, stepAt } from "../../lib/auth/totp";
import { E2E } from "./env";

/**
 * Two-factor sign-in (v6.1 §5.7, D-0198): a role that allows only the authenticator app.
 * First sign-in sets the app up after the password; the next sign-in asks for its code.
 */
const USER = "demo-imran";

async function sql<T = Record<string, unknown>>(q: string, args: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try { return (await c.query(q, args)).rows as T[]; } finally { await c.end(); }
}

/** Types a 6-digit code into the six boxes. */
async function typeCode(page: import("@playwright/test").Page, code: string) {
  for (let i = 0; i < 6; i++) await page.getByLabel(`Digit ${i + 1}`).fill(code[i]!);
}

test.afterAll(async () => {
  await sql(`update public.roles set two_factor = 'off', two_factor_methods = array['email','app'] where id = (select role_id from public.users where username = $1)`, [USER]);
  await sql(`delete from private.user_totp where user_id = (select id from public.users where username = $1)`, [USER]);
});

test("a role with the authenticator app only: set up at first sign-in, then asked for its code", async ({ browser }) => {
  await sql(`update public.roles set two_factor = 'mandatory', two_factor_methods = array['app'], two_factor_remember_days = 0 where id = (select role_id from public.users where username = $1)`, [USER]);
  await sql(`delete from private.user_totp where user_id = (select id from public.users where username = $1)`, [USER]);

  const signInWithPassword = async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto("/sign-in");
    await page.getByLabel("Username, email or mobile number").fill(USER);
    await page.getByLabel("Password", { exact: true }).fill(E2E.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    return { context, page };
  };

  // 1. Set up after the password: the key is shown once; one right code turns it on and signs in.
  const first = await signInWithPassword();
  await expect(first.page.getByRole("heading", { name: "Set up your authenticator app" })).toBeVisible();
  const key = (await first.page.locator("p:has-text('Key:') span.font-mono").innerText()).replace(/\s/g, "");
  const secret = base32Encode(base32Decode(key));
  await typeCode(first.page, hotp(secret, stepAt(Date.now())));
  await first.page.getByRole("button", { name: "Turn on and sign in" }).click();
  await first.page.waitForURL((u) => !u.pathname.startsWith("/sign-in"));
  await first.context.close();

  // 2. Next sign-in: a wrong code is refused, the app's code signs in (the next step, as a code is single use).
  const second = await signInWithPassword();
  await expect(second.page.getByRole("heading", { name: "Enter the code from your authenticator app" })).toBeVisible();
  await expect(second.page.getByRole("button", { name: "Email me a code instead" })).toHaveCount(0);
  await typeCode(second.page, "000000");
  await second.page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(second.page.locator(".qd-signin__error")).toContainText("not right"); // Next.js also renders an empty route-announcer alert
  await typeCode(second.page, hotp(secret, stepAt(Date.now()) + 1));
  await second.page.getByRole("button", { name: "Sign in", exact: true }).click();
  await second.page.waitForURL((u) => !u.pathname.startsWith("/sign-in"));
  await second.context.close();
});
