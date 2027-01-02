import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

const STOLEN = "Stolen-e2e-1"; // the one that stolen-password-stand-in.mjs holds

/**
 * A right username and password used straight at the database service, past QuDesk's sign-in
 * page, open nothing and change nothing (D-0280, D-0282). Runs against the real Supabase
 * services, which the database tests only stand in for.
 */
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const ask = (path: string, method = "GET", token = key, body?: object) => fetch(`${E2E.supabaseUrl}${path}`, {
  method, body: body && JSON.stringify(body), headers: { apikey: key, "content-type": "application/json", authorization: `Bearer ${token}` } });

test("a staff password alone, used outside QuDesk, returns nothing", async () => {
  const signedIn = await ask("/auth/v1/token?grant_type=password", "POST", key, { email: "demo-reception@example.invalid", password: E2E.password });
  expect(signedIn.status).toBe(200);
  const { access_token: token } = await signedIn.json() as { access_token: string };

  for (const table of ["users", "locations", "visits", "persons", "events", "entities", "counters"]) {
    const r = await ask(`/rest/v1/${table}?select=id&limit=5`, "GET", token);
    expect([table, r.status, await r.json()]).toEqual([table, 200, []]);
  }
  const shell = await ask("/rest/v1/rpc/app_shell_context", "POST", token, {});
  expect(await shell.json()).toEqual({ kind: "none" });
  const mine = await ask("/rest/v1/rpc/my_sessions", "POST", token, {});
  expect(mine.ok).toBe(false);
  expect(await mine.text()).toContain("session_ended");
  expect((await ask("/auth/v1/user", "PUT", token, { password: `${E2E.password}-x` })).ok).toBe(false);
});

test("changing a password asks for the current one", async ({ page }) => {
  await signIn(page, "demo-docs");
  const fresh = `${E2E.password}-3`;
  const save = async (current: string, next: string) => {
    await page.goto("/set-password");
    await page.locator('input[name="current"]').fill(current);
    await page.getByLabel("New password").fill(next);
    await page.getByLabel("Type it again").fill(next);
    await page.getByRole("button", { name: "Save and continue" }).click();
  };
  await save("not-my-password-1", fresh);
  await expect(page.getByText("That is not your current password.")).toBeVisible();
  await save(E2E.password, STOLEN);
  await expect(page.getByText("This password is on a public list of stolen passwords.")).toBeVisible();
  for (const [current, next] of [[E2E.password, fresh], [fresh, E2E.password]] as const) {
    await save(current, next);
    await page.waitForURL((u) => !u.pathname.startsWith("/set-password"));
  }
});

test("a manager who asks the database directly to set a Super Admin's password is refused, and it is recorded", async ({ page, context }) => {
  await signIn(page, "demo-manager");
  const parts = (await context.cookies()).filter((c) => /-auth-token(\.\d+)?$/.test(c.name)).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  const { access_token: token } = JSON.parse(Buffer.from(parts.map((c) => c.value).join("").replace(/^base64-/, ""), "base64url").toString()) as { access_token: string };
  const db = new Client({ connectionString: E2E.dbUrl });
  await db.connect();
  try {
    const { id, before } = (await db.query(`select u.id, a.encrypted_password before from public.users u join auth.users a on a.id = u.id where u.username = 'demo'`)).rows[0] as { id: string; before: string };
    const recorded = async () => (await db.query(`select count(*)::int n from public.audit_logs where action = 'users.refused' and resource_id = $1`, [id])).rows[0].n as number;
    const had = await recorded();
    for (const [fn, code, args] of [
      ["set_user_password", "forbidden", { // it does not come from QuDesk's own server
        p_client_event_id: crypto.randomUUID(), p_user_id: id, p_password_hash: `$2a$10$${"a".repeat(53)}`, p_force_reset: true, p_secret: "not-known-to-anyone" }],
      ["force_password_reset", "person_has_more_rights", { p_client_event_id: crypto.randomUUID(), p_user_id: id }],
      ["set_user_status", "person_has_more_rights", { p_client_event_id: crypto.randomUUID(), p_user_id: id, p_status: "suspended" }],
    ] as const) {
      const r = await ask(`/rest/v1/rpc/${fn}`, "POST", token, args);
      expect([fn, r.status, await r.json()]).toEqual([fn, 403, expect.objectContaining({ message: `QD:${code}` })]);
    }
    expect(await recorded()).toBe(had + 3);
    expect((await db.query(`select encrypted_password p from auth.users where id = $1`, [id])).rows[0].p).toBe(before);
  } finally {
    await db.end();
  }
  // The people page offers this manager only a look at them, and says why.
  await page.goto("/settings/users?q=demo");
  await page.locator("tr", { hasText: "Owner" }).getByRole("button", { name: "View" }).click();
  await expect(page.locator("dialog[open]").getByText("They have rights you do not have")).toBeVisible();
  await expect(page.locator("dialog[open]").getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
});

test("a person whose email was changed signs in with the new one", async ({ page, context, browser }) => {
  test.setTimeout(90_000);
  const email = "demo-owner@example.invalid";
  await context.addCookies([{ name: "qd_device", value: await trustThisBrowser(email), url: E2E.appUrl }]);
  await signIn(page, "demo", email);
  const change = async (to: string) => {
    await page.goto("/settings/users?q=demo-docs");
    await page.getByRole("button", { name: "Edit" }).first().click();
    const sheet = page.locator("dialog[open]");
    await sheet.getByLabel("Sign-in email").fill(to);
    await sheet.getByRole("button", { name: "Save", exact: true }).click();
    await expect(sheet.getByText("Saved.", { exact: true }).first()).toBeVisible();
  };
  await change("docs-moved@example.invalid");
  const other = await (await browser.newContext()).newPage();
  await signIn(other, "docs-moved@example.invalid");
  await expect(other).not.toHaveURL(/sign-in/);
  await other.context().close();
  await change("demo-docs@example.invalid");
});

test("a press on Edit counts, also while the form is still loading", async ({ page, context }) => {
  const email = "demo-owner@example.invalid";
  await context.addCookies([{ name: "qd_device", value: await trustThisBrowser(email), url: E2E.appUrl }]);
  await signIn(page, "demo", email);
  const url = "/settings/users?q=demo-docs";
  const html = await (await page.request.get(url)).text();
  let late = 0;
  // What the page does not load itself comes two seconds later, as on a slow line.
  await page.route("**/_next/static/**/*.js", async (route) => {
    if (!html.includes(new URL(route.request().url()).pathname)) { late++; await new Promise((r) => setTimeout(r, 2_000)); }
    await route.continue();
  });
  await page.goto(url);
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Edit" }).first().click();
  await expect(page.locator("dialog[open]").getByLabel("Sign-in email")).toBeVisible();
  expect(late).toBeGreaterThan(0);
  await page.locator("dialog[open]").getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("button", { name: "Edit" }).first()).toBeFocused();
});
