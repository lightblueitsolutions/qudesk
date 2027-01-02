import { describeUserAgent } from "@/lib/format/user-agent";
import { DEFAULT_CLOCK, formatWhen } from "@/lib/time/clock";
import type { Ctx } from "./context";
import { html, t } from "./html";
import { show } from "./respond";

/** What every line of the console's log means (§24.8). A new action gets its words here; a test holds that. */
export const ACTIONS: Record<string, string> = {
  "sign_in.done": "Signed in",
  "sign_in.failed": "Wrong sign-in",
  "sign_in.locked": "Sign-in closed for 30 minutes",
  "sign_in.refused_locked": "Tried while sign-in was closed",
  "set_up.failed": "Wrong set-up code",
  "set_up.done": "Set up their sign-in",
  "confirm.failed": "Wrong code for a change",
  "session.ended": "Session ended by itself",
  "sign_out.done": "Signed out",
  "backup_code.used": "Used a backup code",
  "backup_codes.replaced": "Made new backup codes",
  "authenticator.replaced": "Changed the authenticator app",
  "password.changed": "Changed the password",
  "organisation.added": "Added",
  "organisation.suspended": "Suspended",
  "organisation.reactivated": "Made active again",
  "organisation.deleted": "Deleted",
  "organisation.deletion_done": "Everything is removed",
  "demo.refreshed": "Refreshed the demo",
  "subscription.plan_changed": "Changed the plan",
  "subscription.term_added": "Added a term",
  "subscription.term_cancelled": "Took a term back",
  "payment.recorded": "Recorded a payment",
  "payment.reversed": "Marked a payment as wrong",
  "super_admin.rescued": "Gave a Super Admin",
  "support.accessed": "Opened a support view",
  "plan.added": "Added a plan",
  "plan.changed": "Changed a plan",
  "admin.added": "Product Admin added",
  "admin.reset": "Product Admin starts again",
  "admin.removed": "Product Admin removed",
};
const STEPS: Record<string, string> = { details: "first screen", app: "authenticator app", email: "emailed code", confirm: "code for a change", set_up: "set-up code" };
const WORDS: Record<string, string> = { step: "Step", left: "Codes left", reason: "Reason", locked: "Closed for", minutes: "Minutes", plan: "Plan", term_start: "From", term_end: "To", amount: "Amount", currency: "Currency", paid_on: "Paid on", price: "Price",
  included: "Included for each {location} ({user_plural}, {counter_plural}, {counter_type.display_plural})", active: "Can be chosen", day: "Day", visits: "{Visit_plural} written" };
const VALUES: Record<string, string> = { idle: "30 minutes without use", hours: "8 hours were over", removed: "no longer a Product Admin", account: "that name", address: "that address", ip: "that address" };

interface Line { seq: number; at: string; who: string | null; action: string; org_number: string | null; organisation: string | null; detail: Record<string, unknown>; ip: string; device: string }

const told = (k: string, v: unknown): string => (Array.isArray(v) ? v.map((x) => told(k, x)).join(", ") : k === "step" ? (STEPS[String(v)] ?? String(v)) : (VALUES[String(v)] ?? String(v)));
const details = (l: Line) => Object.entries(l.detail).filter(([k]) => WORDS[k]).map(([k, v]) => `${t(WORDS[k]!)}: ${told(k, v)}`).join(". ");

export async function activityPage(c: Ctx): Promise<Response> {
  const before = Number(c.query.get("before"));
  const lines = await c.as<Line[]>("console_activity", Number.isSafeInteger(before) && before > 0 ? { p_before: before } : {});
  const rows = lines.slice(0, 100);
  return show(c, "Console activity", html`<p>Newest first. Nobody can change or remove a line.</p>
<div class="box"><table><thead><tr>${["When", "Who", "What", t("{Organisation}"), "Details", "From"].map((h) => html`<th scope="col">${h}</th>`)}</tr></thead><tbody>
${rows.map((l) => html`<tr><td>${formatWhen(l.at, DEFAULT_CLOCK, true)}</td><td>${l.who ?? (l.action === "organisation.deletion_done" ? "By itself" : "Unknown")}</td><td>${ACTIONS[l.action] ?? l.action}</td><td>${l.org_number ? html`${l.organisation ?? "Removed"}<br>${l.org_number}` : "-"}</td><td class="wrap">${details(l) || "-"}</td><td>${l.ip}<br>${describeUserAgent(l.device)}</td></tr>`)}</tbody></table></div>
${lines.length > 100 ? html`<p><a href="/activity?before=${rows.at(-1)!.seq}">Older</a></p>` : rows.length === 0 && html`<p>Nothing yet.</p>`}`);
}
