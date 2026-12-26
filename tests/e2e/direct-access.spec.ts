import { expect, test } from "@playwright/test";
import { E2E } from "./env";
import { signIn } from "./helpers";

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
    await page.getByLabel("Current password", { exact: true }).fill(current);
    await page.getByLabel("New password").fill(next);
    await page.getByLabel("Type it again").fill(next);
    await page.getByRole("button", { name: "Save and continue" }).click();
  };
  await save("not-my-password-1", fresh);
  await expect(page.getByText("That is not your current password.")).toBeVisible();
  for (const [current, next] of [[E2E.password, fresh], [fresh, E2E.password]] as const) {
    await save(current, next);
    await page.waitForURL((u) => !u.pathname.startsWith("/set-password"));
  }
});
