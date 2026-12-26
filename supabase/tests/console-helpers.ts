/** The Product Admin Console as QuDesk's server calls it: the anon role, the server secret, and the visitor's address in a header. */
import { createHash, randomBytes } from "node:crypto";
import type { Client } from "pg";
import { db, SERVER_SECRET } from "./helpers";

export const sha = (v: string) => createHash("sha256").update(v).digest("hex");
export const HASH = "$2a$10$" + "a".repeat(53);
export const token = () => sha(randomBytes(16).toString("hex"));
export const sql = async (q: string, args: unknown[] = []) => (await (await db()).query(q, args)).rows;
let n = 0;
/** An address nobody has used in this run. */
export const newIp = () => `10.9.${Math.floor(++n / 250)}.${n % 250}`;

/** One committed call as the server makes it. */
export async function call<T = unknown>(fn: string, args: unknown[], ip = "10.8.0.1", on?: Client): Promise<T> {
  const c: Client = on ?? (await db());
  await c.query("begin");
  try {
    await c.query(`select set_config('request.headers', $1, true)`, [JSON.stringify({ "x-qd-ip": ip, "x-qd-device": "Test browser" })]);
    await c.query("set local role anon");
    const all = [SERVER_SECRET, ...args];
    const r = await c.query(`select public.${fn}(${all.map((_, i) => `$${i + 1}`).join(", ")}) r`, all);
    await c.query("commit");
    return r.rows[0].r as T;
  } catch (e) {
    await c.query("rollback");
    throw e;
  }
}

export interface Admin { id: string; email: string; step: number; backup: string[] }

/** A Product Admin made by hand in the database who has finished the set-up page. */
export async function makeAdmin(tag: string): Promise<Admin> {
  const email = `${tag}-${randomBytes(4).toString("hex")}@example.test`;
  const code = (await sql(`select private.console_add_admin($1, $2) c`, [email, `Admin ${tag}`]))[0].c as string;
  const t = token();
  const backup = Array.from({ length: 10 }, () => randomBytes(5).toString("hex"));
  const ip = newIp();
  if ((await call<{ ok: boolean }>("console_set_up_open", [email, code, t, "sealed-authenticator-secret-of-a-test"], ip)).ok !== true) throw new Error("set-up refused");
  await call("console_set_up_save", [t, HASH, 100, backup.map(sha)], ip);
  if (!(await call<boolean>("console_set_up_finish", [t], ip))) throw new Error("set-up not finished");
  const id = (await sql(`select user_id from public.platform_admins where email = $1`, [email]))[0].user_id as string;
  return { id, email, step: 100, backup };
}

/** All five parts right. Answers the hash of the session token. */
export async function signIn(a: Admin, ip = newIp()): Promise<string> {
  const first = await call<{ try: number; admin: string }>("console_details_try", [a.email], ip);
  const t = token(), s = token();
  await call("console_details_done", [first.try, first.admin, t], ip);
  const app = await call<{ try: number }>("console_app_try", [t], ip);
  await sql(`delete from private.rate_limits where bucket = $1`, [`console_code:${a.id}`]); // many sign-ins in one test run
  const mailed = await call<{ to?: string }>("console_app_done", [t, app.try, ++a.step, null, sha("123456")], ip);
  if (mailed?.to !== a.email) throw new Error("no code sent");
  if (!(await call<{ ok: boolean }>("console_email_done", [t, sha("123456"), s], ip)).ok) throw new Error("not signed in");
  return s;
}
