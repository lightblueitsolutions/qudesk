import { hashPassword } from "@/lib/auth/hash-password";
import { seal, unseal } from "@/lib/auth/seal";
import { groupKey, newTotpSecret, otpauthUri, verifyTotp } from "@/lib/auth/totp";
import { qrSvg } from "@/lib/print/qr";
import { newBackupCodes, newToken, PASSWORD_HINT, passwordGood, sha256 } from "./codes";
import { field, textOf, type Ctx } from "./context";
import { html, trusted } from "./html";
import { codeField, copyButton, error, input, password } from "./page";
import { go, show, stepCookie } from "./respond";
import { CLOSED } from "./step";

/** A new Product Admin's first visit, with the code from the database line that added them (D-0364). It opens no session. */
export const NEW_APP_WRONG = "The code of the app is not right. Check the time on your phone and type the newest code.";

export const appToScan = (key: string, email: string) => html`<p>Scan this with your authenticator app (Google Authenticator, Microsoft Authenticator or another one):</p>
<div class="qr" role="img" aria-label="Code to scan with the authenticator app">${trusted(qrSvg(otpauthUri(key, email, "QuDesk admin console")))}</div>
<p>Or type this key into the app: <span class="key">${groupKey(key)}</span> ${copyButton(key, "the key")}</p>`;

export const backupCodes = (codes: string[]) => html`<p>Each code works once, when you don't have your phone. They are shown only now.</p>
<ol class="codes">${codes.map((x) => html`<li>${x}</li>`)}</ol>
<p>${copyButton(codes.join("\n"), "the backup codes")} <a download="admin-console-backup-codes.txt" href="data:text/plain;charset=utf-8,${encodeURIComponent(`Admin console backup codes. Each works once.\n\n${codes.join("\n")}\n`)}">Download the codes</a></p>`;

const first = (c: Ctx, wrong?: string) => show(c, "Set up your sign-in", html`${error(wrong)}
<p>Use the set-up code you were given. It works once, for 24 hours.</p>
<form method="post" action="/set-up">
${input("email", "Email", { type: "email", attrs: html`autocomplete="username" maxlength="254"` })}
${input("setup_code", "Set-up code", { attrs: html`autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="40"` })}
<button>Continue</button></form>`, { status: wrong ? 400 : 200 });

export const setUpPage = async (c: Ctx) => first(c);

export async function setUpOpen(c: Ctx): Promise<Response> {
  const token = newToken();
  const done = await c.rpc<{ ok?: boolean; locked?: boolean }>("console_set_up_open", {
    p_email: field(c, "email").slice(0, 254), p_setup_code: field(c, "setup_code").slice(0, 40), p_token_hash: sha256(token), p_totp_enc: seal(newTotpSecret(), c.deps.secret),
  });
  if (done.ok) return go(c, "/set-up/sign-in", [stepCookie(token)]);
  await c.deps.wait(1_000);
  return first(c, done.locked ? CLOSED : "The email or the set-up code is not right, or the code is older than 24 hours.");
}

const second = (c: Ctx, s: { email: string; key: string }, wrong?: string) => show(c, "Set up your sign-in", html`${error(wrong)}
<form method="post" action="/set-up/sign-in"><h2>1. Password</h2>
<input type="hidden" name="username" value="${s.email}" autocomplete="username">
${password("password", "New password", "new-password", PASSWORD_HINT)}${password("again", "The same password again", "new-password")}
<h2>2. Authenticator app</h2>${appToScan(s.key, s.email)}
${codeField("code", "Code that the app shows now", "6 digits.")}<button>Continue</button></form>`, { status: wrong ? 400 : 200 });

async function waiting(c: Ctx): Promise<{ email: string; key: string } | null> {
  const s = c.step ? await c.rpc<{ email: string; totp_enc: string } | null>("console_set_up_state", { p_token_hash: sha256(c.step) }) : null;
  const key = s && unseal(s.totp_enc, c.deps.secret);
  return s && key ? { email: s.email, key } : null;
}

export async function setUpSignInPage(c: Ctx): Promise<Response> {
  const s = await waiting(c);
  return s ? second(c, s) : go(c, "/set-up", [stepCookie(null)]);
}

export async function setUpSave(c: Ctx): Promise<Response> {
  const s = await waiting(c);
  if (!s) return go(c, "/set-up", [stepCookie(null)]);
  const typed = field(c, "password");
  if (!passwordGood(typed)) return second(c, s, `This password is too weak. ${PASSWORD_HINT}`);
  if (typed.toLowerCase().includes(s.email.split("@")[0]!.toLowerCase())) return second(c, s, "Leave your email name out of the password.");
  if (typed !== field(c, "again")) return second(c, s, "The two passwords are not the same.");
  if (await c.deps.stolen(typed)) return second(c, s, textOf("stolen_password"));
  const step = verifyTotp(s.key, field(c, "code").replace(/\D/g, ""), c.deps.now());
  if (step === null) return second(c, s, NEW_APP_WRONG);
  const codes = newBackupCodes();
  const productId = await c.rpc<string | null>("console_set_up_save", { p_token_hash: sha256(c.step!), p_password_hash: await hashPassword(typed), p_step: step, p_hashes: codes.map(sha256) });
  if (!productId) return go(c, "/set-up", [stepCookie(null)]);
  return show(c, "Save these now", html`<h2>1. Product ID</h2>
<p>You type it each time you sign in. Save it in your password manager, next to your password. Never send it to anybody.</p>
<p><span class="key">${productId}</span> ${copyButton(productId, "the Product ID")}</p>
<h2>2. Backup codes</h2>${backupCodes(codes)}
<form method="post" action="/set-up/saved"><label class="tick"><input type="checkbox" name="saved" required> I have saved the Product ID and the backup codes</label><button>Finish</button></form>`);
}

export async function setUpFinish(c: Ctx): Promise<Response> {
  const done = c.step && field(c, "saved") ? await c.rpc<boolean>("console_set_up_finish", { p_token_hash: sha256(c.step) }) : false;
  return go(c, done ? "/sign-in?done=set_up" : "/set-up", [stepCookie(null)]);
}
