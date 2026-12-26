import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { base32Decode, base32Encode, hotp, stepAt } from "../../lib/auth/totp";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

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
  await sql(`delete from private.user_totp where user_id in (select id from public.users where username = any($1))`, [[USER, "demo"]]);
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

test("days of grace with a reminder, then nothing opens without it; weakening the rule asks for a fresh code", async ({ browser }) => {
  test.setTimeout(150_000);
  await sql(`update public.roles set two_factor = 'off', two_factor_methods = array['email','app'] where id = (select role_id from public.users where username = $1)`, [USER]);
  await sql(`delete from private.user_totp where user_id in (select id from public.users where username = any($1))`, [[USER, "demo"]]);
  const [{ role }] = await sql<{ role: string }>(`select role_id role from public.users where username = $1`, [USER]) as [{ role: string }];

  const staff = await browser.newContext();
  const desk = await staff.newPage();
  await signIn(desk, USER);
  await desk.goto("/profile");
  await expect(desk.getByTestId("two-factor-banner")).toHaveCount(0);

  // The Super Admin makes it mandatory, with the app, after 7 days.
  const owner = await browser.newContext();
  await owner.addCookies([{ name: "qd_device", value: await trustThisBrowser("demo-owner@example.invalid"), url: E2E.appUrl }]);
  const admin = await owner.newPage();
  await signIn(admin, "demo", "demo-owner@example.invalid");
  await admin.goto(`/settings/roles?role=${role}`);
  const rule = admin.getByTestId("role-two-factor");
  await rule.getByRole("radio", { name: /Mandatory/ }).check();
  await expect(rule.getByLabel("Starts")).toHaveValue("7");
  await rule.getByLabel("Email code").uncheck();
  await rule.getByRole("button", { name: "Save two-factor" }).click();
  await expect(rule.getByText("Saved.")).toBeVisible();
  await expect(admin.getByTestId("two-factor-setup")).toContainText(/^0 of \d+/);

  // Everything still opens, with the reminder on top.
  await desk.goto("/profile");
  await expect(desk.getByTestId("two-factor-banner")).toContainText("Set it up by");
  for (const width of [360, 768, 1366]) {
    await desk.setViewportSize({ width, height: 768 });
    expect(await desk.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `sideways at ${width}`).toBeLessThanOrEqual(0);
    await desk.screenshot({ path: `test-results/screens/two-factor-banner-${width}.png` });
  }

  // The last day is over: the open session is asked for the app before anything else.
  await sql(`update private.two_factor_grace set until_at = now() - interval '1 minute' where user_id = (select id from public.users where username = $1)`, [USER]);
  await desk.goto("/profile");
  await expect(desk).toHaveURL(/\/two-factor$/);
  await expect(desk.getByRole("heading", { name: "Set up two-factor sign-in" })).toBeVisible();
  await desk.getByRole("button", { name: "Set up authenticator app" }).click();
  const key = (await desk.getByTestId("second-step").locator("span.font-mono").innerText()).replace(/\s/g, "");
  await desk.screenshot({ path: "test-results/screens/two-factor-page-1366.png" });
  await typeCode(desk, hotp(key, stepAt(Date.now())));
  await desk.getByRole("button", { name: "Confirm", exact: true }).click();
  await desk.waitForURL((u) => u.pathname !== "/two-factor");
  await desk.goto("/profile");
  await expect(desk).toHaveURL(/\/profile$/);
  await expect(desk.getByTestId("two-factor-banner")).toHaveCount(0);

  // The counter moves, and a remembered computer is not enough to switch the rule off.
  await admin.goto(`/settings/roles?role=${role}`);
  await expect(admin.getByTestId("two-factor-setup")).toContainText(/^1 of \d+/);
  await admin.getByRole("link", { name: "See who has not" }).click();
  await expect(admin).toHaveURL(/two_factor=missing/);
  await expect(admin.getByText("Imran Shaikh")).toHaveCount(0);
  await admin.goto(`/settings/roles?role=${role}`);
  await rule.getByRole("radio", { name: /^Off/ }).check();
  await rule.getByRole("button", { name: "Save two-factor" }).click();
  const fresh = admin.getByTestId("fresh-step");
  await expect(fresh).toContainText("needs a fresh code from you");
  expect((await sql<{ m: string }>(`select two_factor m from public.roles where id = $1`, [role]))[0]!.m).toBe("mandatory");
  await fresh.getByRole("button", { name: "Set up authenticator app" }).click();
  const own = (await fresh.locator("span.font-mono").innerText()).replace(/\s/g, "");
  await typeCode(admin, hotp(own, stepAt(Date.now())));
  await fresh.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect.poll(async () => (await sql<{ m: string }>(`select two_factor m from public.roles where id = $1`, [role]))[0]!.m).toBe("off");
  await owner.close();
  await staff.close();
});
