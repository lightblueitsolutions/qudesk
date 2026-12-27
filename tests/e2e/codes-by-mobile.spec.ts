import { createHash, createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { E2E } from "./env";
import { codeFromAuth, connectPretendSms, query, signIn, trustThisBrowser } from "./helpers";

/**
 * Codes by SMS with the pretend provider (M9): the sign-in code of staff (#156, D-0444) and the code before
 * a booking (#107). The local Supabase does not call the app when it makes a code, as the live one does, so
 * this test hands the code over in its place, signed the same way. Nothing leaves this machine.
 */
const DEMO = `(select id from public.entities where slug = 'demo')`;
const OWNER = "demo-owner@example.invalid";
const STAFF = "demo-rahul";
const EMAIL = `${STAFF}@example.invalid`;
const PHONE = `+9196${String(Date.now()).slice(-8)}`;
const LINK = "E2ECODE";

const waiting = () => query<{ hash: string | null }>(`select nullif(recovery_token, '') hash from auth.users where email = $1`, [EMAIL]).then((r) => r[0]?.hash ?? null);
/** What Supabase does with a new code: hands it to the app, which picks the way. */
async function supabaseHandsOver(before: string | null): Promise<string> {
  await expect.poll(waiting).not.toBe(before);
  const code = await codeFromAuth(EMAIL);
  const [u] = await query<{ id: string }>(`select id from auth.users where email = $1`, [EMAIL]);
  const body = JSON.stringify({ user: { id: u!.id, email: EMAIL }, email_data: { token: code, email_action_type: "magiclink" } });
  const at = String(Math.floor(Date.now() / 1000));
  const key = Buffer.from((process.env.SEND_EMAIL_HOOK_SECRET ?? "").replace(/^v1,whsec_/, ""), "base64");
  const signature = `v1,${createHmac("sha256", key).update(`m.${at}.${body}`).digest("base64")}`;
  const res = await fetch(`${E2E.appUrl}/api/auth/send-email`, { method: "POST", body, headers: { "content-type": "application/json", "webhook-id": "m", "webhook-timestamp": at, "webhook-signature": signature } });
  expect(res.status).toBe(200);
  return code;
}
const sentToStaff = () => query<{ n: number }>(`select count(*)::int n from public.outbox where kind = 'staff_code' and status in ('pending', 'sending', 'sent')`).then((r) => r[0]!.n);
const typeCode = async (page: Page, code: string) => { for (let i = 0; i < 6; i++) await page.getByLabel(`Digit ${i + 1}`).fill(code[i]!); };

test.beforeAll(async () => {
  await query(`delete from public.outbox where entity_id = ${DEMO}`);
  await query(`delete from public.messaging_connections where entity_id = ${DEMO}`);
  await query(`update public.users set phone = $2 where username = $1`, [STAFF, PHONE]);
});
test.afterAll(async () => {
  await query(`delete from public.outbox where entity_id = ${DEMO}`);
  await query(`delete from public.messaging_connections where entity_id = ${DEMO}`);
  await query(`delete from public.settings where entity_id = ${DEMO} and key in ('messages.channels', 'booking_links.require_code')`);
  await query(`update public.booking_links set active = false where code = $1`, [LINK]);
  await query(`update public.users set phone = null where username = $1`, [STAFF]);
});

test("the company switches it on, a staff member confirms the mobile, and signs in with a code sent there", async ({ browser }) => {
  test.setTimeout(150_000);
  const owner = await (await browser.newContext()).newPage();
  await owner.context().addCookies([{ name: "qd_device", value: await trustThisBrowser(OWNER), url: E2E.appUrl }]);
  await signIn(owner, "demo", OWNER);
  await owner.goto("/settings/messaging");
  await connectPretendSms(owner);
  await owner.getByLabel("Sign-in code for your team").selectOption("sms");
  await owner.getByRole("button", { name: "Save channels" }).click();
  await expect(owner.getByText("Saved.")).toBeVisible();

  const page = await (await browser.newContext()).newPage();
  await signIn(page, STAFF, EMAIL);
  await page.goto("/profile");
  const card = page.getByTestId("code-mobile");
  await expect(card).toContainText("Not confirmed");
  let before = await waiting();
  // An open screen is not enough: the password first.
  await expect(card.getByRole("button", { name: "Send me a code" })).toBeDisabled();
  await card.getByLabel("Current password").fill(E2E.password);
  await card.getByRole("button", { name: "Send me a code" }).click();
  const proof = await supabaseHandsOver(before);
  expect(await sentToStaff()).toBe(1);
  // Asking again is refused: the field for the code that is already there stays.
  await card.getByLabel("Current password").fill("not the password");
  await card.getByRole("button", { name: "Send another code" }).click();
  await expect(card.getByRole("alert")).toBeVisible();
  await card.getByLabel("6-digit code").fill(proof);
  await card.getByRole("button", { name: "Confirm" }).click();
  await expect(card.getByText("Confirmed", { exact: true })).toBeVisible();

  // Supabase makes no second code within a minute for one person.
  await query(`update auth.users set recovery_sent_at = now() - interval '5 minutes' where email = $1`, [EMAIL]);
  await query(`update auth.one_time_tokens set created_at = now() - interval '5 minutes' where user_id = (select id from auth.users where email = $1)`, [EMAIL]);
  const phone = await (await browser.newContext()).newPage();
  await phone.goto("/sign-in");
  await phone.getByRole("button", { name: "Sign in another way" }).click();
  await phone.getByRole("button", { name: /Send an OTP to your mobile/ }).click();
  await phone.getByLabel("Enter your username, email or mobile number").fill(STAFF);
  before = await waiting();
  await phone.getByRole("button", { name: "Send OTP" }).click();
  await expect(phone.getByRole("heading", { name: "Enter the OTP" })).toBeVisible();
  const code = await supabaseHandsOver(before);
  expect(await sentToStaff()).toBe(2);
  await typeCode(phone, code);
  await phone.getByRole("button", { name: "Sign in", exact: true }).click();
  await phone.waitForURL((u) => !u.pathname.startsWith("/sign-in"));
  await phone.goto("/profile");
  await expect(phone.getByTestId("recent-sign-ins")).toContainText("code on your mobile");
  // The second browser of this person: they are told (D-0445), and told that codes go to the mobile now.
  await phone.goto("/notifications");
  await expect(phone.getByText(/^New sign-in from Chrome on /).first()).toBeVisible();
  await expect(phone.getByText("Sign-in codes can now come to your mobile.").first()).toBeVisible();
});

// Uses the account that the first test connected.
test("a visitor types a code from an SMS before booking, and a wrong one opens nothing", async ({ page }) => {
  await query(`insert into public.settings (entity_id, level, key, value) values (${DEMO}, 'organisation', 'booking_links.require_code', 'true')`);
  await query(`insert into public.booking_links (entity_id, location_id, label, code, active) select ${DEMO}, l.id, 'Website', $1, true from public.locations l where l.entity_id = ${DEMO} order by l.created_at limit 1 on conflict (code) do update set active = true`, [LINK]);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js*", (r) => r.fulfill({ contentType: "text/javascript",
    body: `let n = 0; window.turnstile = { render(el, o) { el.textContent = "robot check"; setTimeout(() => o.callback("e2e-person-" + ++n), 50); return "w" + n; }, remove() {} };` }));
  const number = `96${String(Date.now()).slice(-8)}`;
  await page.goto(`${E2E.linkUrl}/b/demo/${LINK}`);
  await page.getByRole("textbox", { name: "Mobile number" }).fill(number);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Send me a code" }).click();
  const box = page.getByLabel("Code", { exact: true });
  await expect(box).toBeVisible();
  await expect.poll(async () => (await query<{ status: string }>(`select status from public.outbox where kind = 'link_code' order by created_at desc limit 1`))[0]?.status).toBe("sent");
  // Only the visitor has the code; here it is found from its print.
  const [kept] = await query<{ id: string; code_hash: string }>(`select id::text, code_hash from private.link_codes where phone = $1 order by created_at desc limit 1`, [`+91${number}`]);
  const code = Array.from({ length: 1_000_000 }, (_, i) => i).map((i) => String(i).padStart(6, "0")).find((c) => createHash("sha256").update(`${kept!.id}:${c}`).digest("hex") === kept!.code_hash)!;
  await box.fill(code === "000000" ? "000001" : "000000");
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.getByRole("alert").first()).toBeVisible();
  await expect(page.getByLabel(/Name$/)).toHaveCount(0);
  await box.fill(code);
  await page.getByRole("button", { name: "Check" }).click();
  await page.getByLabel(/Name$/).fill("Leena");
  await page.locator("section", { hasText: "Date" }).getByRole("button").last().click();
  await page.locator("[data-testid=link-shift]:not([disabled])").first().click();
  await page.getByTestId("link-confirm").click();
  await expect(page.getByTestId("link-reference")).toBeVisible();
});
