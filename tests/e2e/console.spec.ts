import { randomBytes } from "node:crypto";
import http from "node:http";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { hotp, stepAt } from "../../lib/auth/totp";
import { E2E } from "./env";
import { codeFromAuth, query } from "./helpers";

/**
 * The Product Admin Console on its own address, in a real browser (v8.1 §24, D-0360 to D-0374):
 * from an empty sign-in to an organisation whose Super Admin signs in and sees their own payment.
 */
const CONSOLE = process.env.E2E_CONSOLE_URL ?? "http://product.admin.console.localhost:3100";
const tag = randomBytes(3).toString("hex");
const ME = `console-${tag}@example.test`;
const PASSWORD = "correct horse 12 battery";
const NEW = { name: `Riverside ${tag}`, slug: `riverside-${tag}`, username: `asha.${tag}`, email: `asha-${tag}@demo.qudesk.in` };
const plan = `Standard ${tag}`;

/** Stands in for the email service: keeps what the app sends. RESEND_BASE_URL points here. */
const mails: { to: string[]; subject: string; text: string }[] = [];
let mailbox: http.Server;
test.beforeAll(async () => {
  mailbox = http.createServer((q, s) => {
    let body = "";
    q.on("data", (d) => { body += d; }).on("end", () => { mails.push(JSON.parse(body)); s.setHeader("content-type", "application/json"); s.end(JSON.stringify({ id: String(mails.length) })); });
  });
  await new Promise<void>((done) => mailbox.listen(3199, "127.0.0.1", done));
});
test.afterAll(() => new Promise<void>((done) => { mailbox.close(() => done()); mailbox.closeAllConnections(); }));

const mailedCode = async () => {
  await expect.poll(() => mails.some((m) => m.to.includes(ME) && /code: \d{6}/.test(m.subject))).toBe(true);
  return /code: (\d{6})/.exec(mails.filter((m) => m.to.includes(ME) && /code: \d{6}/.test(m.subject)).at(-1)!.subject)![1]!;
};
const problems: string[] = [];
/** Looks at the page in view at three widths: nothing hangs out sideways, and the accessibility rules hold. */
async function look(page: Page, name: string) {
  // Forms are behind their headings; open all of them for this look.
  await page.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; }));
  for (const width of [360, 768, 1366]) {
    await page.setViewportSize({ width, height: 768 });
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
    if (scroll > width + 1) problems.push(`${name}: ${scroll}px wide on ${width}px`);
    await page.screenshot({ path: `test-results/screens/console-${name}-${width}.png`, fullPage: true });
  }
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  problems.push(...result.violations.map((v) => `${name}: ${v.id} on ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", ")}`));
}
const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const openPart = (page: Page, name: string) => page.locator("summary", { hasText: name }).click();

test.describe.configure({ mode: "serial" });
let number = "";

test("sets up a sign-in, signs in with all five parts, and brings in an organisation", async ({ page }) => {
  test.setTimeout(120_000);
  const [added] = await query<{ code: string }>("select private.console_add_admin($1, 'Console Tester') code", [ME]);
  await page.goto(`${CONSOLE}/`);
  await expect(page).toHaveURL(`${CONSOLE}/sign-in`);
  await look(page, "sign-in");
  await page.goto(`${CONSOLE}/set-up`);
  await page.getByLabel("Email").fill(ME);
  await page.getByLabel("Set-up code").fill(added!.code);
  await look(page, "set-up");
  await press(page, "Continue");
  const secret = (await page.locator(".key").first().innerText()).replace(/\s/g, "");
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#again").fill(PASSWORD);
  await look(page, "set-up-sign-in");
  await page.getByLabel("Code that the app shows now").fill(hotp(secret, stepAt(Date.now())));
  await press(page, "Continue");
  const productId = await page.locator(".key").first().innerText();
  expect(productId).toMatch(/^[A-Za-z0-9]{15}$/);
  await page.getByLabel(/I have saved/).check();
  await press(page, "Finish");

  // A wrong part says one thing only, whichever it was.
  const start = async (password: string) => {
    await page.goto(`${CONSOLE}/sign-in`);
    await page.getByLabel("Email").fill(ME);
    await page.getByLabel("Product ID").fill(productId);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await press(page, "Continue");
  };
  await start(`${PASSWORD}!`);
  await expect(page.getByRole("alert")).toHaveText("Sign-in details incorrect");
  await start(PASSWORD);
  await look(page, "app-code");
  await page.locator("#code").fill(hotp(secret, stepAt(Date.now()) + 1));
  await press(page, "Continue");
  await look(page, "email-code");
  await page.getByLabel("Code from the email").fill(await mailedCode());
  await press(page, "Sign in");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Organisations");
  await look(page, "organisations");

  await page.goto(`${CONSOLE}/plans/new`);
  await page.getByLabel("Name", { exact: true }).fill(plan);
  await page.getByLabel(/^Price for one/).fill("2700");
  for (const [id, n] of [["users", "20"], ["counters", "10"], ["displays", "3"]] as const) await page.locator(`#${id}`).fill(n);
  await look(page, "plan");
  await press(page, "Add plan");
  await expect(page.getByRole("status")).toContainText("The plan is added");
  await look(page, "plans");

  await page.goto(`${CONSOLE}/add`);
  await page.locator("#name").fill(NEW.name);
  await page.locator("#slug").fill(NEW.slug);
  await page.locator("#plan").selectOption({ label: plan });
  await page.locator("#location_name").fill("Riverside One");
  await page.locator("#location_phone").fill("+91 484 000 0001");
  await page.locator("#location_email").fill("riverside@example.invalid");
  await page.locator("#admin_name").fill("Asha Test");
  await page.locator("#admin_username").fill(NEW.username);
  await page.locator("#admin_email").fill(NEW.email);
  await look(page, "add");
  await press(page, "Add organisation");
  await expect(page.getByRole("status")).toContainText("Give the Super Admin their username");
  number = /\/o\/(\d{10})/.exec(page.url())![1]!;

  await openPart(page, "Record a payment");
  await page.getByLabel("Amount").fill("2,700");
  await page.getByLabel("Payment reference").fill(`UTR ${tag}`);
  await press(page, "Record payment");
  await expect(page.getByRole("status")).toContainText("The payment is recorded");
  await expect(page.getByRole("cell", { name: "₹2,700" }).first()).toBeVisible();
  await look(page, "organisation");
  await page.goto(`${CONSOLE}/activity`);
  await expect(page.getByRole("cell", { name: "Recorded a payment" }).first()).toBeVisible();
  await look(page, "activity");
  await page.goto(`${CONSOLE}/me`);
  await look(page, "me");
  expect(problems).toEqual([]);

  // Pages of the organisations do not exist here, signed in or not.
  for (const path of ["/today", "/settings/users", "/tv", "/api/mcp", "/pac"]) expect((await page.goto(`${CONSOLE}${path}`))!.status(), path).toBe(404);
  await page.goto(`${CONSOLE}/`);
  await press(page, "Sign out");
  await page.goto(`${CONSOLE}/o/${number}`);
  await expect(page).toHaveURL(/\/sign-in/);
});

test("the new Super Admin signs in with an emailed code and sees only their own payment", async ({ page }) => {
  test.setTimeout(90_000);
  // The console does not exist on the address of the organisations.
  for (const path of ["/pac", "/pac/sign-in", "/pac/plans"]) expect((await page.request.get(`${E2E.appUrl}${path}`)).status(), path).toBe(404);
  const pages = [`/o/${number}`, "/plans", "/activity", "/add", "/platform", "/platform/organisations"];
  // Like every unknown page there: a stranger is asked to sign in, and whoever is signed in reads that it does not exist.
  for (const path of pages) expect((await page.goto(path))!.url(), path).toContain("/sign-in");

  await expect.poll(async () => (await query("select 1 from auth.users where email = $1", [NEW.email])).length, { timeout: 30_000 }).toBe(1);
  await page.goto("/sign-in");
  await page.getByRole("button", { name: "Sign in another way" }).click();
  await page.getByRole("list", { name: "Ways to sign in" }).getByRole("button", { name: /email/i }).click();
  await page.getByLabel("Username, email or mobile number").fill(NEW.username);
  await page.getByRole("button", { name: "Send OTP" }).click();
  await expect(page.getByLabel("Digit 1")).toBeVisible();
  const code = await codeFromAuth(NEW.email);
  for (let i = 0; i < 6; i++) await page.getByLabel(`Digit ${i + 1}`).fill(code[i]!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/set-password/);
  await page.getByLabel("New password").fill(`${E2E.password}-new`);
  await page.getByLabel("Type it again").fill(`${E2E.password}-new`);
  await page.getByRole("button", { name: "Save and continue" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/set-password"));

  // The first questions about the organisation have tests of their own.
  await query("update public.entities set setup_completed_at = now() where org_number = $1", [number]);
  await page.goto("/settings/subscription");
  await expect(page.getByTestId("subscription-plan")).toContainText(plan);
  await expect(page.getByTestId("subscription-plan")).toContainText("₹2,700");
  await expect(page.getByRole("cell", { name: `UTR ${tag}` })).toBeVisible();
  await expect(page.locator("main tbody tr")).toHaveCount(1);
  await page.screenshot({ path: "test-results/screens/console-subscription.png", fullPage: true });
  for (const path of pages) expect((await page.goto(path))!.status(), path).toBe(404);
});
