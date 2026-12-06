import { randomBytes } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";

/** Signs in with username and password. Accounts that need a second step read the code from the local mailbox. */
export async function signIn(page: Page, username: string, email?: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Username or email").fill(username);
  await page.getByRole("button", { name: "Continue" }).click();
  const since = Date.now();
  await page.getByLabel("Password").fill(E2E.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  const code = page.getByLabel("6-digit code");
  await expect(page.getByRole("heading", { name: "Enter your code" }).or(page.locator("[data-signed-in]")).first()).toBeVisible().catch(() => null);
  if (await code.isVisible().catch(() => false)) {
    if (!email) throw new Error(`${username} needs a code but no email was given`);
    await code.fill(await latestCode(email, since));
    await page.getByRole("button", { name: "Sign in" }).click();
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
  } finally {
    await c.end();
  }
  return device;
}
