import { createHash, randomBytes } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E } from "./env";
import { query, signIn, trustThisBrowser } from "./helpers";

/**
 * The AI connection from end to end (v8.1 §22, D-0420 to D-0423), with the real sign-in service: two AI apps that know
 * only the link find their way in by themselves, as Claude and ChatGPT do. One speaks the older protocol, one the newest.
 */
const LINK = `${E2E.appUrl}/connect-ai`;
const BACK = "https://ai-app.example.test/callback";
const MODERN = "2026-07-28";
const META = "io.modelcontextprotocol/";
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/screens/ai-${name}.png`, fullPage: true });

interface App { name: string; id: string; modern: boolean; authorize: string; token: string; resource: string; verifier: string }

/** The three places the protocol tells an app to look, in its order. The local stack doesn't pass on a path behind the first two; the fourth is its own. */
async function signInServer(issuer: string): Promise<unknown> {
  const { origin, pathname } = new URL(issuer);
  for (const place of [`/.well-known/oauth-authorization-server${pathname}`, `/.well-known/openid-configuration${pathname}`,
    `${pathname}/.well-known/openid-configuration`, `${pathname}/.well-known/oauth-authorization-server`]) {
    const r = await fetch(origin + place);
    const says = r.ok && r.headers.get("content-type")?.includes("json") ? ((await r.json()) as { registration_endpoint?: string }) : null;
    if (says?.registration_endpoint) return says;
  }
  throw new Error(`${issuer} does not say how to sign in`);
}

/** What an AI app does with nothing but the link: it is refused, told where to sign in, and introduces itself. */
async function newApp(name: string, modern: boolean): Promise<App> {
  const shut = await fetch(LINK, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  expect(shut.status).toBe(401);
  const where = /resource_metadata="([^"]+)"/.exec(shut.headers.get("www-authenticate") ?? "")![1]!;
  const resource = (await (await fetch(where)).json()) as { resource: string; authorization_servers: string[] };
  expect(resource.resource).toBe(LINK);
  const server = (await signInServer(resource.authorization_servers[0]!)) as
    { registration_endpoint: string; authorization_endpoint: string; token_endpoint: string; code_challenge_methods_supported: string[] };
  expect(server.code_challenge_methods_supported).toContain("S256");
  const made = await fetch(server.registration_endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
    client_name: name, redirect_uris: [BACK], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }) });
  expect(made.ok, `${name} registers: ${made.status}`).toBe(true);
  return { name, modern, id: ((await made.json()) as { client_id: string }).client_id, authorize: server.authorization_endpoint, token: server.token_endpoint,
    resource: resource.resource, verifier: randomBytes(32).toString("base64url") };
}

/** Opens the page on which the person allows it. */
async function ask(page: Page, app: App) {
  const u = new URL(app.authorize);
  for (const [k, v] of Object.entries({ response_type: "code", client_id: app.id, redirect_uri: BACK, state: "e2e", resource: app.resource,
    code_challenge: createHash("sha256").update(app.verifier).digest("base64url"), code_challenge_method: "S256" })) u.searchParams.set(k, v);
  await page.goto(u.toString());
}

async function allow(page: Page, app: App): Promise<{ access_token: string; refresh_token: string }> {
  await page.route(`${BACK}**`, (r) => r.fulfill({ contentType: "text/html", body: "<p>Back in the AI app</p>" }));
  await ask(page, app);
  await expect(page.getByRole("heading", { name: `Connect ${app.name} to QuDesk` })).toBeVisible();
  await expect(page.getByTestId("connect-allow")).toContainText("You can disconnect it at any time from your AI Assistant page.");
  await shot(page, `connect-${app.name.toLowerCase()}`);
  await page.getByRole("button", { name: "Allow" }).click();
  await page.waitForURL(`${BACK}**`);
  const code = new URL(page.url()).searchParams.get("code")!;
  const got = await exchange(app, { grant_type: "authorization_code", code, redirect_uri: BACK, code_verifier: app.verifier });
  expect(got.status).toBe(200);
  return (await got.json()) as { access_token: string; refresh_token: string };
}
const exchange = (app: App, form: Record<string, string>) =>
  fetch(app.token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: app.id, ...form }) });

/** One message to QuDesk, in the words of the app's generation. */
async function say(app: App, token: string, method: string, params: Record<string, unknown> = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` };
  if (app.modern) {
    Object.assign(headers, { "mcp-protocol-version": MODERN, "mcp-method": method }, typeof params.name === "string" ? { "mcp-name": params.name } : {});
    params = { ...params, _meta: { [`${META}protocolVersion`]: MODERN, [`${META}clientCapabilities`]: {}, [`${META}clientInfo`]: { name: app.name, version: "1" } } };
  }
  const r = await fetch(LINK, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const text = await r.text();
  return { status: r.status, text, result: (text ? JSON.parse(text) : {}).result as Record<string, unknown> | undefined };
}

async function person(browser: Browser, username: string, email: string, trusted = false) {
  const context = await browser.newContext({ baseURL: E2E.appUrl });
  if (trusted) await context.addCookies([{ name: "qd_device", value: await trustThisBrowser(email), url: E2E.appUrl }]);
  const page = await context.newPage();
  await signIn(page, username, email);
  return page;
}

test("two AI apps connect with only the link, get no visitor's name or number, and stop at once when the role loses its tick", async ({ browser }) => {
  test.setTimeout(240_000);
  const owner = await person(browser, "demo", "demo-owner@example.invalid", true);
  const manager = await person(browser, "demo-manager", "demo-manager@example.invalid");
  const [{ role }] = await query<{ role: string }>(`select role_id role from public.users where username = 'demo-manager'`) as [{ role: string }];
  const claude = await newApp("Claude", false);
  const chatgpt = await newApp("ChatGPT", true);

  await test.step("a role without the tick: no menu entry, no page, no connection", async () => {
    await manager.goto("/profile/ai-assistant");
    await expect(manager.getByTestId("ai-not-available")).toHaveText("Your role doesn't include AI assistant access. Ask whoever manages roles.");
    await expect(manager.getByTestId("ai-connect-link")).toHaveCount(0);
    await expect(manager.getByTestId("profile-menu-ai")).toHaveCount(0);
    await ask(manager, claude);
    await expect(manager.getByTestId("connect-refused")).toContainText("Your role doesn't include AI assistant access.");
    await shot(manager, "refused");
    await manager.goto("/settings/ai-assistant");
    await expect(manager.getByTestId("ai-who-can-use-it")).toHaveCount(0); // the Super Admin's screen
  });

  await test.step("the owner ticks the role: one setting, and none for the whole organisation", async () => {
    await owner.goto("/settings/ai-assistant");
    await expect(owner.getByTestId("ai-who-can-use-it")).toBeVisible();
    await expect(owner.locator("main").getByRole("checkbox")).toHaveCount(0);
    await shot(owner, "rule-screen");
    await owner.goto(`/settings/roles?role=${role}`);
    await expect(owner.getByTestId("role-ai-assistant")).toHaveCount(1);
    await expect(owner.getByRole("checkbox", { name: /^AI Assistant: / })).toHaveCount(0);
    const tick = owner.getByRole("checkbox", { name: /Allow AI assistant \(MCP\)/ });
    await expect(tick).not.toBeChecked();
    await tick.check();
    await expect.poll(async () => (await query(`select ai_assistant from public.roles where id = $1`, [role]))[0]).toEqual({ ai_assistant: true });
    await owner.reload();
    await expect(tick).toBeChecked();
    await shot(owner, "role");
  });

  await test.step("the person's own switch is off, and only it brings the link", async () => {
    await ask(manager, claude);
    await expect(manager.getByTestId("connect-refused")).toContainText("Switch on AI access on your AI Assistant page first.");
    await manager.goto("/profile/ai-assistant");
    const mine = manager.getByRole("checkbox", { name: /My AI access/ });
    await expect(mine).not.toBeChecked();
    await expect(manager.getByTestId("ai-connect-link")).toHaveCount(0);
    await shot(manager, "page-off");
    await mine.check();
    await expect(manager.getByTestId("ai-connect-link")).toHaveText(LINK);
    await expect(manager.getByTestId("ai-status")).toHaveText("No AI connected");
  });

  const c = await allow(manager, claude);
  const g = await allow(manager, chatgpt);

  await test.step("both apps list the tools and read the day, and see nobody", async () => {
    expect(await say(claude, c.access_token, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "Claude", version: "1" } }))
      .toMatchObject({ status: 200, result: { protocolVersion: "2025-11-25" } });
    expect(await say(chatgpt, g.access_token, "server/discover")).toMatchObject({ status: 200, result: { resultType: "complete" } });

    const people = await query<{ name: string; phone: string | null }>(
      `select distinct p.name, c.phone_e164 phone from public.persons p join public.entities e on e.id = p.entity_id left join public.contacts c on c.id = p.contact_id where e.slug = 'demo'`);
    expect(people.length).toBeGreaterThan(20);
    // A visitor may be called as somebody on the staff is, whose name the AI may know.
    const staff = (await query<{ n: string }>(`select lower(u.full_name) n from public.users u join public.entities e on e.id = u.entity_id where e.slug = 'demo'
      union select lower(p.name) from public.providers p join public.entities e on e.id = p.entity_id where e.slug = 'demo'`)).map((x) => x.n).join(" ");
    const names = people.map((p) => p.name).filter((n) => n && !staff.includes(n.toLowerCase()));
    expect(names.length).toBeGreaterThan(10);

    // The day with the most bookings at a location of the manager: today may be a holiday.
    const mine = (await say(claude, c.access_token, "tools/call", { name: "my_access", arguments: {} })).result!.structuredContent as { locations: { id: string; code: string }[] };
    const [full] = await query<{ id: string; date: string; n: number }>(`select location_id id, business_date::text date, count(*)::int n from public.bookings
      where location_id = any($1::uuid[]) group by 1, 2 order by 3 desc limit 1`, [mine.locations.map((l) => l.id)]);
    expect(full!.n).toBeGreaterThan(5);
    const day = { location: mine.locations.find((l) => l.id === full!.id)!.code, date: full!.date };

    for (const [app, token] of [[claude, c.access_token], [chatgpt, g.access_token]] as const) {
      const tools = (await say(app, token, "tools/list")).result!.tools as { name: string }[];
      expect(tools.map((t) => t.name)).toContain("list_bookings");
      let read = "";
      for (const [name, args] of [["list_bookings", day], ["live_view", {}], ["today_summary", {}], ["run_report", { report: "service" }]] as const) {
        const r = await say(app, token, "tools/call", { name, arguments: args });
        expect(r.status, `${app.name} ${name}`).toBe(200);
        expect(r.result!.isError ?? false, `${app.name} ${name}: ${r.text.slice(0, 200)}`).toBe(false);
        read += r.text;
      }
      expect(read).toMatch(/reference/);
      expect(names.filter((n) => read.includes(n))).toEqual([]);
      expect(people.filter((p) => p.phone && read.includes(p.phone.slice(-10)))).toEqual([]);
    }
  });

  await test.step("the pass of an AI app is worth nothing at the database itself", async () => {
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
    const r = await fetch(`${E2E.supabaseUrl}/rest/v1/bookings?select=id&limit=1`, { headers: { apikey: key, authorization: `Bearer ${c.access_token}` } });
    expect(await r.json()).toEqual([]);
  });

  await test.step("two cards, and one can go alone", async () => {
    await manager.goto("/profile/ai-assistant");
    await expect(manager.getByTestId("ai-status")).toHaveText(/^Connected: (Claude, ChatGPT|ChatGPT, Claude)$/);
    await expect(manager.getByTestId("my-ai-connection")).toHaveCount(2);
    await expect(manager.locator("#activity")).toContainText("Viewed");
    await shot(manager, "page-on");
    await manager.getByTestId("my-ai-connection").filter({ hasText: "ChatGPT" }).getByRole("button", { name: "Disconnect" }).click();
    await expect(manager.getByTestId("my-ai-connection")).toHaveCount(1);
    expect((await say(chatgpt, g.access_token, "tools/list")).status).toBe(401);
    expect((await say(claude, c.access_token, "tools/list")).status).toBe(200);
  });

  await test.step("the tick is taken away: the next ask is refused, at once and for good", async () => {
    await owner.goto(`/settings/roles?role=${role}`);
    await owner.getByRole("checkbox", { name: /Allow AI assistant \(MCP\)/ }).uncheck();
    await expect.poll(async () => (await query(`select ai_assistant from public.roles where id = $1`, [role]))[0]).toEqual({ ai_assistant: false });
    const r = await say(claude, c.access_token, "tools/call", { name: "list_bookings", arguments: {} });
    expect(r.status).toBe(401);
    expect(r.text).not.toMatch(/reference/);
    expect((await exchange(claude, { grant_type: "refresh_token", refresh_token: c.refresh_token })).ok).toBe(false);
    await owner.goto("/settings/ai-assistant");
    await expect(owner.getByTestId("ai-connection-row")).toHaveCount(0);
    await expect(async () => {
      await owner.reload();
      await expect(owner.locator("#ai-activity")).toContainText("Refused: Your role doesn't include AI assistant access.", { timeout: 2000 });
    }).toPass({ timeout: 20_000 });
    await shot(owner, "activity");
  });

  await owner.context().close();
  await manager.context().close();
});

/** On a slow device somebody presses before the page's script runs. The switch must never show what is not saved. */
test("a role's AI switch pressed while the page still loads shows what is saved", async ({ browser }) => {
  const owner = await person(browser, "demo", "demo-owner@example.invalid", true);
  const [{ role }] = await query<{ role: string }>(`select role_id role from public.users where username = 'demo-manager'`) as [{ role: string }];
  const saved = async () => (await query<{ on: boolean }>(`select ai_assistant "on" from public.roles where id = $1`, [role]))[0]!.on;
  const before = await saved();

  let letScriptsRun = () => {};
  const pressed = new Promise<void>((resolve) => { letScriptsRun = resolve; });
  await owner.route("**/_next/static/**/*.js", async (route) => { await pressed; await route.continue(); });
  await owner.goto(`/settings/roles?role=${role}`, { waitUntil: "commit" });
  const tick = owner.getByRole("checkbox", { name: /Allow AI assistant \(MCP\)/ });
  try {
    await tick.waitFor();
    await expect(tick).toBeDisabled();
    await tick.click({ force: true });
    letScriptsRun();
    await expect(tick).toBeEnabled();
    await owner.waitForLoadState("networkidle");
    expect({ shown: await tick.isChecked(), saved: await saved() }).toEqual({ shown: before, saved: before });

    await tick.setChecked(!before);
    await expect.poll(saved).toBe(!before);
    await owner.reload();
    await tick.setChecked(before);
    await expect.poll(saved).toBe(before);
  } finally {
    letScriptsRun();
    await query(`update public.roles set ai_assistant = $2 where id = $1 and ai_assistant <> $2`, [role, before]);
    await owner.context().close();
  }
});
