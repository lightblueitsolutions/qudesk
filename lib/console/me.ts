import { hashPassword } from "@/lib/auth/hash-password";
import { seal, unseal } from "@/lib/auth/seal";
import { newTotpSecret, verifyTotp } from "@/lib/auth/totp";
import { newBackupCodes, PASSWORD_HINT, passwordGood, passwordRight, sha256 } from "./codes";
import { field, textOf, type Ctx } from "./context";
import { html } from "./html";
import { codeField, copyButton, error, freshStep, input, password, said } from "./page";
import { go, show } from "./respond";
import { appToScan, backupCodes, NEW_APP_WRONG } from "./set-up";
import { change, judgeStep } from "./step";

/** A Product Admin's own sign-in, and starting another one's again. Nobody is added or removed here (§24.5). */
const DONE: Record<string, string> = { password: "Your password is changed. You are signed out everywhere else.", app: "Your new authenticator app works from now on." };
interface Admin { id: string; full_name: string; email: string; me: boolean; set_up: boolean }

export async function mePage(c: Ctx, wrong: string | null = null): Promise<Response> {
  const admins = await c.as<Admin[]>("console_admins");
  const me = c.me!;
  return show(c, "My sign-in", html`${said(DONE[c.query.get("done") ?? ""])}${error(wrong)}
<p>${me.full_name}, ${me.email}</p>
<h2>Password</h2><form method="post" action="/me/password">
<input type="hidden" name="username" value="${me.email}" autocomplete="username">
${password("current", "Current password", "current-password")}${password("password", "New password", "new-password", PASSWORD_HINT)}${password("again", "The same password again", "new-password")}
${codeField("code", "Code from your authenticator app", "Or one of your backup codes.")}<button>Change password</button></form>
<h2>Authenticator app</h2><p><a href="/me/app">Change to another phone or app</a></p>
<h2>Backup codes</h2><p${me.backup_codes_left < 4 ? html` class="bad"` : ""}>${me.backup_codes_left} of 10 left.</p>
<form method="post" action="/me/codes">${freshStep(c, "codes-code")}<button>Make 10 new codes</button></form>
<h2>Product Admins</h2><div class="box"><table><thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Sign-in</th></tr></thead><tbody>
${admins.map((a) => html`<tr><td>${a.full_name}${a.me && " (you)"}</td><td>${a.email}</td><td>${a.set_up ? "Set up" : "Not set up yet"}</td></tr>`)}</tbody></table></div>
<p class="hint">They are added and removed only in the database, by the owner.</p>
${admins.filter((a) => !a.me).map((a) => html`<details><summary>${a.full_name} lost their phone and backup codes</summary>
<form method="post" action="/me/reset"><input type="hidden" name="admin" value="${a.id}"><p>Their sign-in ends at once. You get a set-up code to give to them yourself.</p>
<label for="reason-${a.id}">Reason</label><input id="reason-${a.id}" name="reason" required minlength="5" maxlength="300">${freshStep(c, `reset-code-${a.id}`)}<button>End their sign-in</button></form></details>`)}`, { status: wrong ? 400 : 200 });
}

export async function changePassword(c: Ctx): Promise<Response> {
  const next = field(c, "password");
  if (!passwordGood(next)) return mePage(c, `This password is too weak. ${PASSWORD_HINT}`);
  if (next !== field(c, "again")) return mePage(c, "The two passwords are not the same.");
  if (await c.deps.stolen(next)) return mePage(c, textOf("stolen_password"));
  const wrong = await judgeStep(c, field(c, "code"), (asked) => passwordRight(field(c, "current"), asked.password_hash));
  if (wrong) return mePage(c, wrong);
  const refused = await change(c, async () => c.as("console_change_password", { p_password_hash: await hashPassword(next) }));
  return refused ? mePage(c, refused) : go(c, "/me?done=password");
}

export async function appChangePage(c: Ctx, wrong: string | null = null, sealed = seal(newTotpSecret(), c.deps.secret)): Promise<Response> {
  const key = unseal(sealed, c.deps.secret);
  if (!key) return go(c, "/me/app");
  return show(c, "Change the authenticator app", html`${error(wrong)}<form method="post" action="/me/app"><input type="hidden" name="app" value="${sealed}">
${appToScan(key, c.me!.email)}${codeField("code", "Code that the new app shows now", "6 digits.")}${c.me!.confirmed ? null : input("step_code", "Code from the old app", { hint: "Or one of your backup codes.", attrs: html`autocomplete="off"` })}
<button>Use the new app</button></form><p><a href="/me">Back</a></p>`, { status: wrong ? 400 : 200 });
}

export async function changeApp(c: Ctx): Promise<Response> {
  const sealed = field(c, "app").slice(0, 400);
  const key = unseal(sealed, c.deps.secret);
  if (!key) return go(c, "/me/app");
  const step = verifyTotp(key, field(c, "code").replace(/\D/g, ""), c.deps.now());
  if (step === null) return appChangePage(c, NEW_APP_WRONG, sealed);
  const wrong = await change(c, () => c.as("console_replace_app", { p_totp_enc: sealed, p_step: step }));
  return wrong ? appChangePage(c, wrong, sealed) : go(c, "/me?done=app");
}

export async function newCodes(c: Ctx): Promise<Response> {
  const codes = newBackupCodes();
  const wrong = await change(c, () => c.as("console_new_backup_codes", { p_hashes: codes.map(sha256) }));
  return wrong ? mePage(c, wrong) : show(c, "New backup codes", html`<p>The old codes no longer work.</p>${backupCodes(codes)}<p><a href="/me">I have saved them</a></p>`);
}

export async function resetAdmin(c: Ctx): Promise<Response> {
  let code = "";
  const wrong = await change(c, async () => { code = await c.as<string>("console_reset_admin", { p_admin: field(c, "admin"), p_reason: field(c, "reason") }); });
  return wrong ? mePage(c, wrong) : show(c, "Set-up code", html`<p>Give this code to them yourself, by phone or in person. It works once, for 24 hours, on the page <span class="key">/set-up</span> of this address.</p>
<p><span class="key">${code}</span> ${copyButton(code, "the set-up code")}</p><p><a href="/me">Back</a></p>`);
}
