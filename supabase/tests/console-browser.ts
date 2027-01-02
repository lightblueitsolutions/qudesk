/** A small browser for the console's pages: keeps cookies, sends forms the way a page does, reads the sent emails. */
import { hotp, stepAt } from "../../lib/auth/totp";
import { answer } from "../../lib/console/app";
import { Refused, type Deps } from "../../lib/console/context";
import type { StaffEmail } from "../../lib/email/send";
import { db, SERVER_SECRET } from "./helpers";
import { newIp, sql } from "./console-helpers";

export const ORIGIN = "https://product.admin.console.localhost";
export const outbox: StaffEmail[] = [];
let clock = Date.now();
/** A new code of the authenticator works once, so a test moves on to the next one. */
export const nextCode = () => { clock += 30_000; };
export const codeNow = (secret: string) => hotp(secret, stepAt(clock));

export const deps: Deps = {
  secret: SERVER_SECRET,
  now: () => clock,
  newSignIn: () => undefined,
  wait: async () => undefined,
  stolen: async (password) => password.startsWith("stolen "),
  later: (work) => { pending.push(work()); },
  sendEmail: async (m) => { outbox.push(m); return true; },
  // A test has one connection, so calls made side by side go one after another.
  rpc: <T>(fn: string, args: Record<string, unknown>, from: { ip: string; device: string }) => {
    const next = line.then(() => call<T>(fn, args, from));
    line = next.catch(() => undefined);
    return next;
  },
};
let line: Promise<unknown> = Promise.resolve();
async function call<T>(fn: string, args: Record<string, unknown>, from: { ip: string; device: string }): Promise<T> {
  const c = await db();
  await c.query("begin");
  try {
    await c.query(`select set_config('request.headers', $1, true)`, [JSON.stringify({ "x-qd-ip": from.ip, "x-qd-device": from.device })]);
    await c.query("set local role anon");
    const names = ["p_secret", ...Object.keys(args)];
    const r = await c.query(`select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) r`, [SERVER_SECRET, ...Object.values(args)]);
    await c.query("commit");
    return r.rows[0].r as T;
  } catch (e) {
    await c.query("rollback");
    const code = /^QD:([a-z_]+)/.exec((e as Error).message)?.[1];
    throw code ? new Refused(code) : e;
  }
}
const pending: Promise<unknown>[] = [];

export interface Seen { status: number; path: string; text: string; html: string; headers: Headers }
const plainText = (h: string) => h.replace(/<(style|script)[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

export class Browser {
  cookies = new Map<string, string>();
  last: Seen | null = null;
  constructor(readonly ip = newIp()) {}

  async send(method: string, path: string, form?: Record<string, string>, headers: Record<string, string> = {}): Promise<Seen> {
    const url = new URL(path, ORIGIN);
    const response = await answer(new Request(url, {
      method, body: form ? new URLSearchParams(form) : undefined,
      headers: { host: url.host, "x-forwarded-for": this.ip, "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0", "sec-fetch-site": "same-origin", cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "), ...headers },
    }), url.pathname, deps);
    while (pending.length) await pending.shift(); // a test has one connection
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...rest] = line.split("; ");
      const [k, v] = pair!.split("=", 2) as [string, string];
      if (rest.includes("Max-Age=0")) this.cookies.delete(k); else this.cookies.set(k, v);
    }
    const body = await response.text();
    this.last = { status: response.status, path: url.pathname, html: body, text: plainText(body), headers: response.headers };
    const to = response.headers.get("location");
    return to ? this.send("GET", to) : this.last;
  }
  open = (path: string) => this.send("GET", path);

  /** Fills in and sends the form with this action on the page in view, hidden fields included. */
  async submit(action: string, values: Record<string, string> = {}, nth = 0): Promise<Seen> {
    const form = [...this.last!.html.matchAll(/<form method="post" action="([^"]*)"[\s\S]*?<\/form>/g)].filter((m) => m[1] === action)[nth]?.[0];
    if (!form) throw new Error(`No form ${action} on ${this.last!.path}: ${this.last!.text.slice(0, 300)}`);
    const sent: Record<string, string> = {};
    // A list sends its chosen option, or the first one.
    for (const [, name, options] of form.matchAll(/<select[^>]* name="([^"]*)"[^>]*>([\s\S]*?)<\/select>/g)) {
      const chosen = /<option[^>]* selected/.exec(options!)?.[0] ?? options!;
      sent[name!] = values[name!] ?? (/ value="([^"]*)"/.exec(chosen)?.[1] ?? "");
    }
    for (const [tag] of form.matchAll(/<(input|textarea)\b[^>]*>/g)) {
      const name = / name="([^"]*)"/.exec(tag)?.[1];
      const value = / value="([^"]*)"/.exec(tag)?.[1];
      if (!name || (/ type="checkbox"/.test(tag) && !(name in values))) continue;
      if (/ required/.test(tag) && !(name in values) && !value) throw new Error(`Field ${name} of ${action} is required`);
      sent[name] = values[name] ?? value ?? "";
    }
    for (const name of Object.keys(values)) if (!(name in sent)) throw new Error(`No field ${name} in ${action}`);
    return this.send("POST", action, sent);
  }
}

export interface Person { email: string; password: string; productId: string; secret: string; backup: string[] }

/** A new Product Admin who goes through the whole set-up page. */
export async function setUp(tag: string, b = new Browser()): Promise<Person> {
  const email = `${tag}-${Math.random().toString(36).slice(2, 8)}@example.test`;
  const code = (await sql(`select private.console_add_admin($1, $2) c`, [email, `Admin ${tag}`]))[0].c as string;
  const password = "correct horse 12 battery";
  await b.open("/set-up");
  await b.submit("/set-up", { email, setup_code: code });
  const secret = /for typing|<span class="key">([A-Z2-7 ]{32,})<\/span>/.exec(b.last!.html)![1]!.replace(/ /g, "");
  nextCode();
  const saved = await b.submit("/set-up/sign-in", { password, again: password, code: codeNow(secret) });
  const productId = /<span class="key">([A-Za-z0-9]{15})<\/span>/.exec(saved.html)![1]!;
  const backup = [...saved.html.matchAll(/<li>([a-z0-9]{10})<\/li>/g)].map((m) => m[1]!);
  await b.submit("/set-up/saved", { saved: "on" });
  return { email, password, productId, secret, backup };
}

export const emailedCode = (to: string) => /code: (\d{6})/.exec(outbox.filter((m) => m.to === to && /sign-in code/.test(m.subject)).at(-1)!.subject)![1]!;

/** Signs in with all five parts. */
export async function enter(p: Person, b = new Browser()): Promise<Browser> {
  await sql(`delete from private.rate_limits where bucket like 'console_code:%'`);
  await b.open("/sign-in");
  await b.submit("/sign-in", { email: p.email, product_id: p.productId, password: p.password });
  nextCode();
  await b.submit("/sign-in/app", { code: codeNow(p.secret) });
  await b.submit("/sign-in/email", { code: emailedCode(p.email) });
  return b;
}
