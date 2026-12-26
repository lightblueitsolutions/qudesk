import { newEmailCode, newToken, passwordRight, readStep, same, sha256 } from "./codes";
import { field, type Ctx } from "./context";
import { html } from "./html";
import { codeEmail } from "./mails";
import { codeField, error, input, password, said } from "./page";
import { go, sessionCookie, show, stepCookie } from "./respond";
import { CLOSED, WRONG } from "./step";

/**
 * Signing in (v8.1 §24.4): email, Product ID and password together, then the authenticator,
 * then the code that was emailed. Whatever is wrong, the words are the same, and a wrong
 * answer never comes sooner than one second.
 */
const FLOOR_MS = 1_000;
const DONE: Record<string, string> = {
  set_up: "Your sign-in is ready. Sign in now.",
  out: "You are signed out.",
  again: "That took too long, or sign-in was closed. Start again.",
  ended: "You were signed out. This happens after 30 minutes without use, after 8 hours, or when something about your sign-in changed.",
};

const start = (c: Ctx, wrong?: string | null) => show(c, "Sign in", html`${said(DONE[c.query.get("done") ?? ""])}${error(wrong)}
<form method="post" action="/sign-in">
${input("email", "Email", { type: "email", attrs: html`autocomplete="username" maxlength="254"` })}
${input("product_id", "Product ID", { attrs: html`autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="40"` })}
${password("password", "Password", "current-password")}
<button>Continue</button></form>`, { status: wrong ? 400 : 200, cookies: wrong ? [stepCookie(null)] : [] });

const app = (c: Ctx, wrong?: string | null) => show(c, "Authenticator app", html`${error(wrong)}
<form method="post" action="/sign-in/app">
${codeField("code", "Code from your authenticator app", "6 digits. Without your phone, type one of your backup codes.")}
<button>Continue</button></form><p><a href="/sign-in">Start again</a></p>`, { status: wrong ? 400 : 200 });

const email = (c: Ctx, wrong?: string | null, news?: string) => show(c, "Emailed code", html`${said(news)}${error(wrong)}
<p>We sent a code to your email address. It works for 10 minutes.</p>
<form method="post" action="/sign-in/email">${codeField("code", "Code from the email", "6 digits.")}<button>Sign in</button></form>
<form method="post" action="/sign-in/email/again"><button>Send a new code</button></form><p><a href="/sign-in">Start again</a></p>`, { status: wrong ? 400 : 200 });

/** Answers "no" after at least one second, however quickly it was known. */
async function no(c: Ctx, since: number, make: () => Response): Promise<Response> {
  await c.deps.wait(Math.max(FLOOR_MS - (c.deps.now() - since), 0));
  return make();
}
const restart = (c: Ctx) => go(c, "/sign-in?done=again", [stepCookie(null)]);

export const signInPage = async (c: Ctx) => (c.me ? go(c, "/") : start(c));

export async function details(c: Ctx): Promise<Response> {
  const since = c.deps.now();
  const asked = await c.rpc<{ locked?: boolean; try: number; admin: string | null; password_hash: string | null; product_id: string }>("console_details_try", { p_email: field(c, "email").slice(0, 254) });
  if (asked.locked) return no(c, since, () => start(c, CLOSED));
  const idRight = same(field(c, "product_id").trim(), asked.product_id);
  const right = (await passwordRight(field(c, "password"), asked.password_hash)) && idRight && asked.admin !== null;
  const token = right ? newToken() : null;
  await c.rpc("console_details_done", { p_try: asked.try, p_admin: asked.admin, p_token_hash: token && sha256(token) });
  return token ? go(c, "/sign-in/app", [stepCookie(token)]) : no(c, since, () => start(c, WRONG));
}

export const appPage = async (c: Ctx) => (c.step ? app(c) : go(c, "/sign-in"));

export async function appCode(c: Ctx): Promise<Response> {
  const since = c.deps.now();
  if (!c.step) return restart(c);
  const asked = await c.rpc<{ gone?: boolean; locked?: boolean; try: number; totp_enc: string; last_step: number }>("console_app_try", { p_token_hash: sha256(c.step) });
  if (asked.gone) return restart(c);
  if (asked.locked) return no(c, since, () => app(c, CLOSED));
  const code = newEmailCode();
  const done = await c.rpc<{ to?: string; wait?: boolean; has_code?: boolean } | null>("console_app_done", { p_token_hash: sha256(c.step), p_try: asked.try, ...readStep(c, field(c, "code"), asked), p_code_hash: sha256(code) });
  if (!done) return no(c, since, () => app(c, WRONG));
  return mail(c, done, code);
}

async function mail(c: Ctx, done: { to?: string; wait?: boolean; has_code?: boolean }, code: string): Promise<Response> {
  if (done.to && (await c.deps.sendEmail(codeEmail(done.to, code)))) return go(c, "/sign-in/email");
  return email(c, done.wait ? `3 codes were sent in 5 minutes. ${done.has_code ? "Use the last one, or wait" : "Wait"} 5 minutes and press Send a new code.` : "The code could not be sent. Wait a moment and press Send a new code.");
}

export const emailPage = async (c: Ctx) => (c.step ? email(c) : go(c, "/sign-in"));

export async function emailAgain(c: Ctx): Promise<Response> {
  if (!c.step) return restart(c);
  const code = newEmailCode();
  const done = await c.rpc<{ gone?: boolean; to?: string; wait?: boolean; has_code?: boolean }>("console_email_again", { p_token_hash: sha256(c.step), p_code_hash: sha256(code) });
  return done.gone ? restart(c) : mail(c, done, code);
}

export async function emailCode(c: Ctx): Promise<Response> {
  const since = c.deps.now();
  if (!c.step) return restart(c);
  const session = newToken();
  const done = await c.rpc<{ gone?: boolean; locked?: boolean; ok?: boolean }>("console_email_done", { p_token_hash: sha256(c.step), p_code_hash: sha256(field(c, "code").replace(/\D/g, "")), p_session_hash: sha256(session) });
  if (done.gone) return restart(c);
  if (done.locked) return no(c, since, () => email(c, CLOSED));
  if (!done.ok) return no(c, since, () => email(c, WRONG));
  return go(c, "/", [sessionCookie(session), stepCookie(null)]);
}

export async function signOut(c: Ctx): Promise<Response> {
  if (c.session) await c.rpc("console_sign_out", { p_session_hash: sha256(c.session) });
  return go(c, "/sign-in?done=out", [sessionCookie(null), stepCookie(null)]);
}
