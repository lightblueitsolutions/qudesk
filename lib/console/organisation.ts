import { randomUUID } from "node:crypto";
import { DEFAULT_CLOCK, formatWhen } from "@/lib/time/clock";
import { field, type Ctx } from "./context";
import { addDays, dateOr, day, money, termEnd, termLength, uuidOr } from "./format";
import { html, t, type Html, type Part } from "./html";
import { left, STATUS } from "./organisations";
import { copyButton, error, freshStep, input, said } from "./page";
import { go, show } from "./respond";
import { change } from "./step";

/** One organisation: its terms and payments, and everything the console can do for it. */
interface Term { id: string; plan: string; plan_id: string; start: string; end: string | null; status: string; price: number; currency: string }
interface Payment { id: string; paid_on: string; amount: number; currency: string; reference: string; plan: string; status: string }
export interface Organisation {
  org_number: string; name: string; status: string; suspended_at: string | null; today: string; since: string | null; current: string | null; demo: boolean; last_end: string | null;
  terms: Term[]; payments: Payment[]; plans: { id: string; name: string }[];
}
const DONE: Record<string, string> = {
  added: "Added. Give the Super Admin their username. On the sign-in page they choose Sign in another way, type the code from their email and choose a password. That works within a minute.",
  plan: "The new plan counts from today.", term: "The term is added.", taken_back: "The term is taken back.", payment: "The payment is recorded.", reversed: "The payment is marked as wrong.",
  suspended: t("Suspended. Everybody in this {organisation} is shut out from their next click. Nothing is deleted."), active: "Active again. Everybody can sign in as before.",
  demo: t("The demo has a full week up to today. Days that had {visit_plural} already stay as they were."),
  deleted: t("This {organisation} is being deleted. Its name, terms and payments stay."),
  rescued: "Done. They choose Sign in another way, type the code from their email and set a new password.",
};
const TERM: Record<string, string> = { ended: "Ended by a new plan", cancelled: "Does not count" };

/** A form that sends once: the hidden number makes a second press of the same form count for nothing. */
const form = (c: Ctx, o: Organisation, what: string, body: Part, button: string) => html`<form method="post" action="/o/${o.org_number}/${what}"><input type="hidden" name="cid" value="${randomUUID()}">${body}${freshStep(c, `${what}-code`)}<button>${button}</button></form>`;
const part = (title: string, open: boolean, body: Html) => html`<details${open && " open"}><summary>${title}</summary>${body}</details>`;

const load = (c: Ctx) => c.as<Organisation | null>("console_organisation", { p_org_number: c.params[0] });
interface Use { locations: number; use: { kind: string; used: number; included: number | null; most: number | null; until: string | null }[] }
const KIND: Record<string, string> = { users: "{User_plural}", counters: "{Counter_plural}", displays: "{Counter_type.display_plural}" };
/** What the plan costs and what is used of it (D-0372). */
const usage = (u: Use, price: Term | undefined, today: string) => html`<h2>Use</h2>
${price && html`<p>${money(price.price, price.currency)} for each ${t("{location}")} a month, ${u.locations} ${t(u.locations === 1 ? "{location}" : "{location_plural}")}: ${money(price.price * Math.max(u.locations, 1), price.currency)} a month, without GST.</p>`}
<div class="box"><table><thead><tr>${["", "In use", "Included", "New ones"].map((h) => html`<th scope="col">${h}</th>`)}</tr></thead><tbody>${u.use.map((x) => html`<tr><th scope="row">${t(KIND[x.kind]!)}</th><td>${x.used}</td><td>${x.included ?? "No limit"}</td>
<td>${x.included === null || x.used < x.included ? "Can be added" : x.until && x.until < today ? html`<span class="bad">Refused since ${day(x.until)}</span>` : x.used >= x.most! ? html`<span class="bad">Refused: more than a tenth over</span>` : x.until ? html`<span class="bad">Up to ${x.most}, until ${day(x.until)}</span>` : `Up to ${x.most} for 14 days`}</td></tr>`)}</tbody></table></div>`;
const missing = (c: Ctx) => show(c, "Not found", html`<p>${t("There is no {organisation} with this ID.")} <a href="/">Back</a></p>`, { status: 404 });

interface Deletion { from: string | null; ready: boolean; backup_at: string | null; asked_at: string | null; done_at: string | null }
const termTable = (o: Organisation, state: (x: Term) => string) => html`<h2>Terms</h2><div class="box"><table><thead><tr>${["Plan", "Start", "End", "Length", "State"].map((h) => html`<th scope="col">${h}</th>`)}</tr></thead><tbody>
${o.terms.map((x) => html`<tr><td>${x.plan}</td><td>${day(x.start)}</td><td>${day(x.end)}</td><td>${x.end ? termLength(x.start, x.end) : "-"}</td><td>${state(x)}</td></tr>`)}</tbody></table></div>`;
const paymentTable = (o: Organisation) => html`<h2 id="payments">Payments</h2>${o.payments.length ? html`<div class="box"><table><thead><tr>${["Date", "Amount", "Reference", "Plan", "Status"].map((h) => html`<th scope="col">${h}</th>`)}</tr></thead><tbody>
${o.payments.map((y) => html`<tr><td>${day(y.paid_on)}</td><td>${money(y.amount, y.currency)}</td><td>${y.reference}</td><td>${y.plan}</td><td>${y.status === "received" ? "Received" : "Marked as wrong"}</td></tr>`)}</tbody></table></div>` : html`<p>None yet.</p>`}`;

/** What is left of a deleted organisation: for the books, and nothing to press (D-0373). */
const deletedPage = (c: Ctx, o: Organisation, d: Deletion, wrong?: string) => show(c, o.name, html`${said(DONE[c.query.get("done") ?? ""])}${wrong && error(wrong)}
<p>${t("{Organisation} ID")} ${o.org_number} ${copyButton(o.org_number, "the ID")}</p>
<p>Deleted on ${day(d.asked_at)}. ${d.done_at ? "Everything else is removed." : "The rest is being removed now. That takes some minutes, and longer after years of use."}</p>
${termTable(o, (x) => TERM[x.status] ?? "Over")}${paymentTable(o)}
<p><a href="/">Back</a></p>`, { status: wrong ? 400 : 200 });

export async function organisationPage(c: Ctx, wrong: { what: string; text: string } | null = null): Promise<Response> {
  const [o, use, gone] = await Promise.all([load(c), c.as<Use | null>("console_organisation_use", { p_org_number: c.params[0] }), c.as<Deletion | null>("console_deletion", { p_org_number: c.params[0] })]);
  if (!o || !use || !gone) return missing(c);
  if (o.status === "deleted") return deletedPage(c, o, gone, wrong?.text);
  const now = o.terms.find((x) => x.id === o.current);
  const live = o.terms.filter((x) => x.status === "active" || x.status === "suspended");
  const next = o.last_end && o.last_end >= o.today ? addDays(o.last_end, 1) : o.today;
  const v = (what: string, name: string, otherwise: string) => (wrong?.what === what ? field(c, name) : otherwise);
  const bad = (what: string) => (wrong?.what === what ? error(wrong.text) : null);
  const days = now?.end ? Math.round((Date.parse(now.end) - Date.parse(o.today)) / 86_400_000) : null;
  const state = (x: Term) => TERM[x.status] ?? (x.id === o.current ? (x.end && x.end < o.today ? "Over" : "Now") : x.start > o.today ? "To come" : "Over");
  // A form that this page does not offer now, such as one from an old tab.
  const gap = (wrong?.what === "demo" && !o.demo) || (wrong?.what === "delete" && !gone.ready);
  return show(c, o.name, html`${said(DONE[c.query.get("done") ?? ""])}${gap && error(wrong!.text)}
<p>${t("{Organisation} ID")} ${o.org_number} ${copyButton(o.org_number, "the ID")}</p>
<p>${STATUS[o.status] ?? o.status}${o.suspended_at && html` since ${day(o.suspended_at)}`}. ${now ? html`Plan ${now.plan}${days !== null && html`, <span${days <= 30 && live.length && o.last_end === now.end ? html` class="bad"` : ""}>${left(days)}</span>`}.` : "No plan."} Subscriber since ${day(o.since)}.</p>
${usage(use, now, o.today)}
${termTable(o, state)}
${part("Add the next term", wrong?.what === "term", html`${bad("term")}${form(c, o, "term", html`
${input("start", "First day", { type: "date", value: v("term", "start", next) })}${input("end", "Last day", { type: "date", value: v("term", "end", termEnd(next, 1)) })}`, "Add term")}`)}
${part("Change the plan", wrong?.what === "plan", html`${bad("plan")}${o.plans.some((p) => p.id !== now?.plan_id) ? form(c, o, "plan", html`<p>The new plan counts from today. The running term ends yesterday, and terms to come no longer count.</p>
<label for="plan">New plan</label><select id="plan" name="plan">${o.plans.filter((p) => p.id !== now?.plan_id).map((p) => html`<option value="${p.id}"${v("plan", "plan", "") === p.id && " selected"}>${p.name}</option>`)}</select>
${input("plan_end", "Last day of the term", { type: "date", value: v("plan", "plan_end", termEnd(o.today, 1)) })}`, "Change plan") : html`<p>There is no other plan. <a href="/plans">Add a plan</a></p>`}`)}
${live.length > 1 && part("Take back the last term", wrong?.what === "take-back", html`${bad("take-back")}${form(c, o, "take-back", html`<p>For a term that was typed wrongly: ${day(live[0]!.start)} to ${day(live[0]!.end)}.</p><input type="hidden" name="term" value="${live[0]!.id}">
${input("take_back_reason", "Reason", { value: v("take-back", "take_back_reason", ""), attrs: html`minlength="5" maxlength="300"` })}`, "Take back")}`)}
${paymentTable(o)}
${now && part("Record a payment", wrong?.what === "payment", html`${bad("payment")}${form(c, o, "payment", html`
${input("paid_on", "Day the money came in", { type: "date", value: v("payment", "paid_on", o.today), attrs: html`max="${o.today}"` })}
${input("amount", "Amount", { value: v("payment", "amount", ""), attrs: html`inputmode="decimal" autocomplete="off" maxlength="13"` })}
${input("currency", "Currency", { value: v("payment", "currency", now.currency), attrs: html`maxlength="3" autocapitalize="characters"` })}
${input("reference", "Payment reference", { value: v("payment", "reference", ""), hint: "The number of the transfer or receipt. Never a card or bank account number.", attrs: html`autocomplete="off" maxlength="80"` })}
<label for="for">For the term</label><select id="for" name="for">${o.terms.filter((x) => x.status !== "cancelled").map((x) => html`<option value="${x.id}"${v("payment", "for", o.current ?? "") === x.id && " selected"}>${x.plan}, ${day(x.start)} to ${day(x.end)}</option>`)}</select>`, "Record payment")}`)}
${o.payments.some((y) => y.status === "received") && part("Mark a payment as wrong", wrong?.what === "reverse", html`${bad("reverse")}${form(c, o, "reverse", html`
<label for="payment">Payment</label><select id="payment" name="payment">${o.payments.filter((y) => y.status === "received").map((y) => html`<option value="${y.id}">${day(y.paid_on)}, ${money(y.amount, y.currency)}, ${y.reference}</option>`)}</select>
${input("reverse_reason", "Reason", { value: v("reverse", "reverse_reason", ""), attrs: html`minlength="5" maxlength="300"` })}`, "Mark as wrong")}`)}
<h2>Access</h2>
${o.status === "suspended" ? part("Make active again", wrong?.what === "status", html`${bad("status")}${form(c, o, "status", html`<input type="hidden" name="status" value="active">
${input("status_reason", "Reason", { value: v("status", "status_reason", ""), attrs: html`minlength="5" maxlength="300"` })}`, "Make active")}`)
    : part("Suspend", wrong?.what === "status", html`${bad("status")}${form(c, o, "status", html`<input type="hidden" name="status" value="suspended"><p>Everybody is shut out from their next click, also in the middle of a working day. Nothing is deleted.</p>
${input("status_reason", "Reason", { value: v("status", "status_reason", ""), attrs: html`minlength="5" maxlength="300"` })}`, "Suspend")}`)}
${part("Give a Super Admin", wrong?.what === "rescue", html`${bad("rescue")}${form(c, o, "rescue", html`<p>${t("Only for an {organisation} that has no active Super Admin. First make sure who is asking, on the phone number they gave at the start. The person must be a {user} there already.")}</p>
${input("username", "Their username", { value: v("rescue", "username", ""), attrs: html`autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="60"` })}
${input("rescue_reason", "Reason", { value: v("rescue", "rescue_reason", ""), attrs: html`minlength="5" maxlength="300"` })}`, "Make them Super Admin")}`)}
${o.demo && part("Refresh the demo", wrong?.what === "demo", html`${bad("demo")}${form(c, o, "demo", html`<p>${t("Writes made-up {visit_plural} for the last 7 days up to now, and some {booking_plural} for the next 3 days. Days that have {visit_plural} stay as they are. It takes some seconds.")}</p>`, "Refresh the demo")}`)}
${part("Open a support view", wrong?.what === "support", html`${bad("support")}${form(c, o, "support", html`<p>${t("Read only. The {organisation} sees in its own audit trail that you opened it, and why.")}</p>
${input("support_reason", "Reason", { value: v("support", "support_reason", ""), attrs: html`minlength="5" maxlength="300"` })}`, "Open")}`)}
${gone.ready ? part("Delete for good", wrong?.what === "delete", html`${bad("delete")}${form(c, o, "delete", html`<p>${t("Removes every {user}, {person}, {booking}, {visit} record and file of this {organisation}. It can't be undone. Its name, ID, terms and payments stay, and so do the two logs that nobody can change; the names of its {user_plural} are in one of them, and so is every reason that somebody typed. Copies stay in the backups until those run out.")}</p>
<p>Last backup: ${gone.backup_at ? formatWhen(gone.backup_at, DEFAULT_CLOCK, true) : "none"}.</p>
${input("delete_id", t("Type the {organisation} ID"), { value: v("delete", "delete_id", ""), attrs: html`autocomplete="off" inputmode="numeric" maxlength="20"` })}
${input("delete_reason", "Reason", { value: v("delete", "delete_reason", ""), attrs: html`minlength="5" maxlength="300"` })}`, "Delete for good")}`) : o.status === "suspended" && html`<p>It can be deleted from ${day(gone.from)}, after 90 days suspended.</p>`}
<p><a href="/">Back</a></p>`, { status: wrong ? 400 : 200 });
}


/** What each form sends, and what is said when it worked. */
const ACTS: Record<string, (c: Ctx) => { fn: string; args: Record<string, unknown>; done: string }> = {
  term: (c) => ({ fn: "console_add_term", args: { p_start: dateOr(field(c, "start")), p_end: dateOr(field(c, "end")) }, done: "term" }),
  plan: (c) => ({ fn: "console_change_plan", args: { p_plan: uuidOr(field(c, "plan")), p_term_end: dateOr(field(c, "plan_end")) }, done: "plan" }),
  "take-back": (c) => ({ fn: "console_cancel_term", args: { p_term: uuidOr(field(c, "term")), p_reason: field(c, "take_back_reason") }, done: "taken_back" }),
  payment: (c) => ({ fn: "console_record_payment", args: { p: {
    term: uuidOr(field(c, "for")), paid_on: dateOr(field(c, "paid_on")), amount: /^\d{1,10}(\.\d+)?$/.test(field(c, "amount").replace(/[,\s]/g, "")) ? field(c, "amount").replace(/[,\s]/g, "") : null,
    currency: field(c, "currency").trim().toUpperCase(), reference: field(c, "reference"),
  } }, done: "payment" }),
  reverse: (c) => ({ fn: "console_reverse_payment", args: { p_payment: uuidOr(field(c, "payment")), p_reason: field(c, "reverse_reason") }, done: "reversed" }),
  status: (c) => ({ fn: "console_set_status", args: { p_status: field(c, "status"), p_reason: field(c, "status_reason") }, done: field(c, "status") === "active" ? "active" : "suspended" }),
  rescue: (c) => ({ fn: "console_rescue_super_admin", args: { p_username: field(c, "username"), p_reason: field(c, "rescue_reason") }, done: "rescued" }),
  delete: (c) => ({ fn: "console_delete_organisation", args: { p_typed: field(c, "delete_id"), p_reason: field(c, "delete_reason") }, done: "deleted" }),
  demo: () => ({ fn: "console_refresh_demo", args: {}, done: "demo" }),
};
/** The demo is filled a day at a time, from a week ago to three days ahead, so that no call is long (D-0374). */
const DEMO_DAYS = Array.from({ length: 11 }, (_, i) => i - 7);
export const ACT_NAMES = Object.keys(ACTS).join("|");

export async function organisationAct(c: Ctx): Promise<Response> {
  const [org, what] = c.params as [string, string];
  const { fn, args, done } = ACTS[what]!(c);
  const wrong = await change(c, async () => {
    if (what !== "demo") return c.as(fn, { p_client_event_id: uuidOr(field(c, "cid")), p_org_number: org, ...args });
    for (const p_offset of DEMO_DAYS) await c.as(fn, { p_client_event_id: randomUUID(), p_org_number: org, p_offset });
  });
  return wrong ? organisationPage(c, { what, text: wrong }) : go(c, `/o/${org}?done=${done}`);
}

interface Support {
  locations: { code: string; name: string; time_zone: string | null; counters: number; displays: number }[];
  users: Record<string, number>; roles: { name: string; tier: number }[]; settings: { level: string; key: string; value: unknown }[];
}

export async function supportView(c: Ctx): Promise<Response> {
  const org = c.params[0]!;
  let s: Support | null = null;
  const wrong = await change(c, async () => { s = await c.as<Support>("console_support_view", { p_client_event_id: uuidOr(field(c, "cid")), p_org_number: org, p_reason: field(c, "support_reason") }); });
  if (wrong || !s) return organisationPage(c, { what: "support", text: wrong ?? "" });
  const { locations, users, roles, settings } = s as Support;
  const table = (heads: string[], rows: Part[][]) => (rows.length ? html`<div class="box"><table><thead><tr>${heads.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead><tbody>${rows.map((r) => html`<tr>${r.map((x) => html`<td>${x}</td>`)}</tr>`)}</tbody></table></div>` : html`<p>None.</p>`);
  return show(c, `Support view: ${org}`, html`<p>Read only. That you opened this is written in both logs.</p>
<h2>${t("{Location_plural}")}</h2>${table(["ID", "Name", "Time zone", t("{Counter_plural}"), t("{Counter_type.display_plural}")], locations.map((l) => [l.code, l.name, l.time_zone ?? "As the whole", l.counters, l.displays]))}
<h2>${t("{User_plural}")}</h2>${table(["Status", "Number"], Object.entries(users))}
<h2>Roles</h2>${table(["Name", "Tier"], roles.map((r) => [r.name, r.tier]))}
<h2>Changed settings</h2>${table(["Level", "Setting", "Value"], settings.map((x) => [x.level, x.key, JSON.stringify(x.value)]))}
<p><a href="/o/${org}">Back</a></p>`);
}
