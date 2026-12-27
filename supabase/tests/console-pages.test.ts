/** The Product Admin Console's pages against the real database: every line of standard §24.10 that a page can show. */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ACTIONS } from "../../lib/console/activity";
import { closeDb, makeOrg, type Org } from "./helpers";
import { Browser, codeNow, emailedCode, enter, nextCode, outbox, setUp, type Person } from "./console-browser";
import { sql } from "./console-helpers";

vi.mock("server-only", () => ({}));

const ROOT = path.resolve(__dirname, "..", "..");
const WRONG = "Sign-in details incorrect";
let me: Person;
let colleague: Person;
let org: Org;
const forget = () => sql(`delete from private.console_locks`).then(() => sql(`update private.console_tries set counts = false`));

beforeAll(async () => {
  org = await makeOrg("pages");
  me = await setUp("me");
  colleague = await setUp("colleague");
});
beforeEach(forget);
afterAll(closeDb);

describe("setting up", () => {
  it("shows the Product ID and 10 backup codes once, and opens no session", async () => {
    expect(me.productId).toMatch(/^[A-Za-z0-9]{15}$/);
    expect(me.backup).toHaveLength(10);
    const b = new Browser();
    const p = await setUp("fresh", b);
    expect(b.last!.text).toContain("Your sign-in is ready. Sign in now.");
    expect(b.cookies.size).toBe(0);
    expect((await b.open("/set-up/sign-in")).html).not.toContain(p.productId);
    await sql(`select private.console_remove_admin($1)`, [p.email]);
  });

  it("refuses a wrong code, a weak password and two different ones", async () => {
    const b = new Browser();
    await b.open("/set-up");
    expect((await b.submit("/set-up", { email: me.email, setup_code: "AAAAA-AAAAA-AAAAA-AAAAA" })).text).toContain("The email or the set-up code is not right");
    const email = "weak@example.test";
    const code = (await sql(`select private.console_add_admin($1, 'Weak') c`, [email]))[0].c;
    await b.submit("/set-up", { email, setup_code: ` ${code.toLowerCase()} ` });
    const say = async (password: string, again = password) => (await b.submit("/set-up/sign-in", { password, again, code: "000000" })).text;
    expect(await say("short1")).toContain("too weak");
    expect(await say("only letters here")).toContain("too weak");
    expect(await say("weak is my name 12")).toContain("Leave your email name out");
    expect(await say("stolen one 1234")).toContain("list of stolen passwords");
    expect(await say("long enough 1234", "long enough 1235")).toContain("not the same");
    expect(await say("long enough 1234")).toContain("The code of the app is not right");
    await sql(`select private.console_remove_admin($1)`, [email]);
  });
});

describe("signing in", () => {
  it("needs all five parts, in order", async () => {
    const b = new Browser();
    // No later page opens by its address alone.
    for (const p of ["/", "/activity", "/me", "/sign-in/app", "/sign-in/email"]) expect([p, (await b.open(p)).text.includes("Product ID")]).toEqual([p, true]);
    await b.open("/sign-in");
    expect((await b.submit("/sign-in", { email: me.email.toUpperCase(), product_id: me.productId, password: me.password })).path).toBe("/sign-in/app");
    expect((await b.open("/activity")).path).toBe("/sign-in");
    await b.open("/sign-in/app");
    nextCode();
    expect((await b.submit("/sign-in/app", { code: codeNow(me.secret) })).path).toBe("/sign-in/email");
    expect((await b.open("/activity")).path).toBe("/sign-in");
    await b.open("/sign-in/email");
    const mail = outbox.at(-1)!;
    expect(mail).toMatchObject({ to: me.email, subject: expect.stringMatching(/^Admin console sign-in code: \d{6}$/) });
    expect(mail.text).not.toMatch(/https?:|Product ID/);
    await b.submit("/sign-in/email", { code: emailedCode(me.email) });
    expect((await b.open("/activity")).text).toContain("Console activity");
    expect(b.last!.text).toContain(`Product ID ${me.productId}`);
  });

  it("says the same for every wrong part, and never which", async () => {
    const pages = new Set<string>();
    for (const wrong of [{ email: "nobody@example.test" }, { password: "wrong password 1" }, { product_id: "Ab3defghijkmnpq" }, { product_id: me.productId.toLowerCase() }]) {
      const b = new Browser();
      await b.open("/sign-in");
      const r = await b.submit("/sign-in", { email: me.email, product_id: me.productId, password: me.password, ...wrong });
      expect(r.text).toContain(WRONG);
      expect(r.status).toBe(400);
      pages.add(r.text);
      await forget();
      }
    expect(pages.size).toBe(1);
    const b = new Browser();
    await b.open("/sign-in");
    await b.submit("/sign-in", { email: me.email, product_id: me.productId, password: me.password });
    expect((await b.submit("/sign-in/app", { code: "000000" })).text).toContain(WRONG);
    nextCode();
    await b.submit("/sign-in/app", { code: codeNow(me.secret) });
    const right = emailedCode(me.email);
    expect((await b.submit("/sign-in/email", { code: right === "123456" ? "654321" : "123456" })).text).toContain(WRONG);
  });

  it("does not open for the Super Admin of an organisation with their right password", async () => {
    const [u] = await sql(`select email from public.users where id = $1`, [org.adminId]);
    const b = new Browser();
    await b.open("/sign-in");
    expect((await b.submit("/sign-in", { email: u.email, product_id: me.productId, password: me.password })).text).toContain(WRONG);
  });

  it("closes for 30 minutes after five wrong tries and emails every Product Admin", async () => {
    await sql(`update private.console_notices set emailed_at = now() - interval '1 hour' where emailed_at is null or emailed_at > now() - interval '1 hour'`);
    outbox.length = 0;
    for (let i = 0; i < 5; i++) {
      const b = new Browser();
      await b.open("/sign-in");
      expect((await b.submit("/sign-in", { email: me.email, product_id: me.productId, password: "wrong password 1" })).text).toContain(WRONG);
    }
    const b = new Browser();
    await b.open("/sign-in");
    const r = await b.submit("/sign-in", { email: me.email, product_id: me.productId, password: me.password });
    expect(r.text).toContain("Too many wrong tries. Sign-in is closed for 30 minutes.");
    const locks = outbox.filter((m) => m.subject === "Admin console: sign-in closed for 30 minutes");
    expect(new Set(locks.map((m) => m.to))).toEqual(new Set((await sql(`select email from public.platform_admins where active`)).map((r) => r.email)));
    expect(locks[0]!.text).not.toMatch(/https?:|@/);
  });

  it("takes a backup code instead of the app, but still asks for the emailed code", async () => {
    await sql(`delete from private.rate_limits`);
    const b = new Browser();
    await b.open("/sign-in");
    await b.submit("/sign-in", { email: me.email, product_id: me.productId, password: me.password });
    expect((await b.submit("/sign-in/app", { code: me.backup[0]!.toUpperCase() })).path).toBe("/sign-in/email");
    await b.submit("/sign-in/email", { code: emailedCode(me.email) });
    expect((await b.open("/me")).text).toContain("9 of 10 left");
    expect(outbox.some((m) => m.subject === "Admin console: a backup code was used")).toBe(true);
  });
});

describe("every answer", () => {
  it("is private, plain and from here only", async () => {
    const b = await enter(me);
    for (const path of ["/sign-in/app", "/activity", "/me", "/me/app", "/nothing"]) {
      const h = (await b.open(path)).headers;
      const csp = h.get("content-security-policy")!;
      expect([path, csp]).toEqual([path, expect.stringMatching(/^default-src 'none'; .*frame-ancestors 'none'$/)]);
      expect(csp).not.toMatch(/https?:|unsafe|\*/);
      expect([h.get("cache-control"), h.get("referrer-policy"), h.get("x-robots-tag")]).toEqual(["no-store", "no-referrer", "noindex, nofollow"]);
    }
    const page = (await b.open("/activity")).html;
    expect(page).not.toMatch(/https?:|<img|<link|src=|font-face/);
    expect((await new Browser().open("/robots.txt")).html).toBe("User-agent: *\nDisallow: /\n");
  });

  it("knows no page, file or API of the organisations", async () => {
    const b = await enter(me);
    for (const path of ["/today", "/queue", "/settings", "/connect-ai", "/api/version", "/_next/static/x.js", "/favicon.ico", "/sw.js", "/tv", "/b/x", "/platform", "/.well-known/oauth-protected-resource"])
      expect([path, (await b.open(path)).status, (await new Browser().open(path)).status]).toEqual([path, 404, 404]);
  });

  it("refuses a form sent from another site", async () => {
    const b = await enter(me);
    for (const h of [{ "sec-fetch-site": "same-site" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "none" }] as Record<string, string>[])
      expect((await b.send("POST", "/me/codes", {}, h)).status).toBe(403);
    expect((await b.send("DELETE", "/me")).status).toBe(405);
  });

  it("keeps its cookies to this address and out of reach of scripts", async () => {
    const b = new Browser();
    await b.open("/sign-in");
    const line: string[] = [];
    const real = Headers.prototype.getSetCookie;
    Headers.prototype.getSetCookie = function () { const v = real.call(this); line.push(...v); return v; };
    try { await enter(me, b); } finally { Headers.prototype.getSetCookie = real; }
    expect(line.length).toBeGreaterThan(1);
    for (const l of line) expect(l).toMatch(/^__Host-[a-z_]+=[A-Za-z0-9_-]*; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=\d+$/);
  });
});

describe("my sign-in", () => {
  it("asks for a new code when the last one is older than 5 minutes, and then makes new backup codes", async () => {
    const b = await enter(me);
    await sql(`update private.console_sessions set confirmed_at = now() - interval '6 minutes'`);
    await b.open("/me");
    expect((await b.submit("/me/codes", { step_code: "000000" })).text).toContain("That code is not right");
    nextCode();
    const r = await b.submit("/me/codes", { step_code: codeNow(me.secret) });
    expect(r.text).toContain("The old codes no longer work");
    me.backup = [...r.html.matchAll(/<li>([a-z0-9]{10})<\/li>/g)].map((m) => m[1]!);
    expect(me.backup).toHaveLength(10);
  });

  it("changes the password only with the current one and a code", async () => {
    const b = await enter(me);
    await b.open("/me");
    const next = "another good 34 phrase";
    nextCode();
    expect((await b.submit("/me/password", { current: "wrong", password: next, again: next, code: codeNow(me.secret) })).text).toContain("The password or the code is not right.");
    nextCode();
    expect((await b.submit("/me/password", { current: me.password, password: "stolen one 1234", again: "stolen one 1234", code: codeNow(me.secret) })).text).toContain("list of stolen passwords");
    expect((await b.submit("/me/password", { current: me.password, password: next, again: next, code: codeNow(me.secret) })).text).toContain("Your password is changed");
    me.password = next;
    await enter(me);
  });

  it("changes the authenticator app after a code of the new one", async () => {
    const b = await enter(me);
    const page = await b.open("/me/app");
    const secret = /<span class="key">([A-Z2-7 ]{32,})<\/span>/.exec(page.html)![1]!.replace(/ /g, "");
    expect((await b.submit("/me/app", { code: "000000" })).text).toContain("The code of the app is not right");
    nextCode();
    expect((await b.submit("/me/app", { code: codeNow(secret) })).text).toContain("Your new authenticator app works");
    me.secret = secret;
    await enter(me);
  });

  it("starts a colleague's sign-in again, who then sets it up anew", async () => {
    const b = await enter(me);
    await b.open("/me");
    const [them] = await sql(`select user_id from public.platform_admins where email = $1`, [colleague.email]);
    const r = await b.submit("/me/reset", { admin: them.user_id, reason: "Lost phone" });
    const code = /<span class="key">((?:[A-Z2-9]{5}-?){4})<\/span>/.exec(r.html)![1]!;
    const n = new Browser();
    await n.open("/set-up");
    expect((await n.submit("/set-up", { email: colleague.email, setup_code: code })).path).toBe("/set-up/sign-in");
  });
});

describe("console activity", () => {
  it("has words for everything the console writes down", async () => {
    const b = await enter(me);
    const seen = (await sql(`select distinct action from private.platform_audit`)).map((r) => r.action as string);
    expect(seen.length).toBeGreaterThan(10);
    expect(seen.filter((a) => !ACTIONS[a])).toEqual([]);
    const page = await b.open("/activity");
    for (const words of ["Signed in", "Used a backup code", "Changed the password"]) expect(page.text).toContain(words);
    expect(page.text).not.toMatch(/undefined|\[object|NaN/);
    expect(page.text).not.toContain("wrong password 1");
  });
});

describe("the Product ID is found nowhere else (§24.10)", () => {
  it("in no table, email or log line, after a set-up, right and wrong sign-ins and a new code", async () => {
    const said: string[] = [];
    const spies = (["log", "info", "warn", "error"] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a) => { said.push(a.map(String).join(" ")); }));
    const b = new Browser();
    await b.open("/sign-in");
    await b.submit("/sign-in", { email: me.email, product_id: me.productId, password: "wrong password 2" });
    await b.submit("/sign-in", { email: "nobody@example.test", product_id: me.productId, password: "wrong password 2" });
    await enter(me);
    spies.forEach((s) => s.mockRestore());
    expect(said.filter((x) => x.includes(me.productId))).toEqual([]);
    expect(outbox.length).toBeGreaterThan(0);
    expect(JSON.stringify(outbox)).not.toContain(me.productId);
    const tables = (await sql(`select format('%I.%I', n.nspname, c.relname) t from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'private', 'auth') and c.relkind = 'r'`)).map((r) => r.t as string);
    expect(tables.length).toBeGreaterThan(60);
    const found: string[] = [];
    for (const t of tables) if ((await sql(`select exists (select 1 from ${t} x where strpos(x::text, $1) > 0) e`, [me.productId]))[0]!.e) found.push(t);
    expect(found).toEqual(["private.product_identity"]);
  });

  it("in no function or file outside the console", async () => {
    const readers = (await sql(`select p.proname from pg_proc p where p.prosrc like '%product_identity%' order by 1`)).map((r) => r.proname as string);
    expect(readers.filter((n) => !n.startsWith("console_"))).toEqual([]);
    const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
    const named = ["app", "components", "lib", "scripts"].flatMap((d) => files(path.join(ROOT, d))).filter((f) => /product_?id\b/i.test(fs.readFileSync(f, "utf8"))).map((f) => path.relative(ROOT, f));
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((f) => !f.startsWith("lib/console/"))).toEqual([]);
  });
});
