import type { Ctx } from "./context";
import { day, termLength } from "./format";
import { html, t } from "./html";
import { copyButton, said } from "./page";
import { show } from "./respond";

/** The first page (v8.1 §24.6): one row for each organisation, and nothing of theirs beyond these columns. */
interface Row {
  org_number: string; name: string; status: string; plan: string | null; term_start: string | null; term_end: string | null; renewed_to: string | null;
  days_left: number | null; last_payment: string | null; since: string | null;
}
export const STATUS: Record<string, string> = { active: "Active", suspended: "Suspended", deleted: "Deleted" };
export const left = (n: number) => (n < 0 ? `ended ${-n} day${n === -1 ? "" : "s"} ago` : n === 0 ? "ends today" : `${n} day${n === 1 ? "" : "s"} left`);
const DONE: Record<string, string> = {};

const end = (r: Row) => (!r.term_end ? "Not set" : html`${day(r.term_end)}<br><span${r.days_left! <= 30 && !r.renewed_to ? html` class="bad"` : ""}>${left(r.days_left!)}</span>${r.renewed_to && html`<br>Next term to ${day(r.renewed_to)}`}`);

export async function organisationsPage(c: Ctx): Promise<Response> {
  const get = (k: string) => (c.query.get(k) ?? "").slice(0, 120);
  const page = Math.min(Math.max(Math.trunc(Number(get("page"))) || 1, 1), 100_000);
  const p = { q: get("q"), status: get("status"), plan: get("plan"), ending: get("ending") === "1", page };
  const r = await c.as<{ total: number; deletable: number; page: number; size: number; plans: string[]; rows: Row[] }>("console_organisations", { p });
  const pages = Math.max(Math.ceil(r.total / r.size), 1);
  const to = (n: number) => `/?${new URLSearchParams({ q: p.q, status: p.status, plan: p.plan, ending: p.ending ? "1" : "", page: String(n) })}`;
  const heads = [t("{Organisation}"), t("{Organisation} ID"), "Status", "Current plan", "Subscription term", "End date", "Payment dates", "Subscriber since"];
  return show(c, t("{Organisation_plural}"), html`${said(DONE[get("done")])}
${r.deletable > 0 && html`<p>${r.deletable} ${t(r.deletable === 1 ? "{organisation}" : "{organisation_plural}")} can be deleted: suspended for 90 days or more. <a href="/?status=deletable">Show</a></p>`}
<form method="get" action="/" class="inline" role="search">
<div><label for="q">Name or ID</label><input id="q" name="q" value="${p.q}"></div>
<div><label for="status">Status</label><select id="status" name="status"><option value="">All</option>${Object.entries({ ...STATUS, deletable: "Suspended for 90 days" }).map(([k, v]) => html`<option value="${k}"${p.status === k && " selected"}>${v}</option>`)}</select></div>
<div><label for="plan">Plan</label><select id="plan" name="plan"><option value="">All</option>${r.plans.map((x) => html`<option${p.plan === x && " selected"}>${x}</option>`)}</select></div>
<label class="tick"><input type="checkbox" name="ending" value="1"${p.ending && " checked"}> Ends within 30 days</label><button>Show</button></form>
<p><a href="/add">${t("Add {organisation}")}</a></p>
${r.rows.length ? html`<div class="box"><table><caption>${r.total} ${t(r.total === 1 ? "{organisation}" : "{organisation_plural}")}</caption><thead><tr>${heads.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead><tbody>
${r.rows.map((x) => html`<tr><td class="wrap"><a href="/o/${x.org_number}">${x.name}</a></td><td>${x.org_number} ${copyButton(x.org_number, `the ID of ${x.name}`)}</td><td>${STATUS[x.status] ?? x.status}</td><td>${x.plan ?? "None"}</td>
<td>${x.term_start ? html`${day(x.term_start)} to ${day(x.term_end)}${x.term_end && html`<br>${termLength(x.term_start, x.term_end)}`}` : "None"}</td><td>${end(x)}</td>
<td>${x.last_payment ? day(x.last_payment) : "None yet"}<br><a href="/o/${x.org_number}#payments" aria-label="Show all payments of ${x.name}">Show all</a></td><td>${day(x.since)}</td></tr>`)}</tbody></table></div>
${pages > 1 && html`<p>${r.page > 1 && html`<a href="${to(r.page - 1)}">Previous</a> `}Page ${r.page} of ${pages}${r.page < pages && html` <a href="${to(r.page + 1)}">Next</a>`}</p>`}`
    : html`<p>${p.q || p.status || p.plan || p.ending || page > 1 ? html`Nothing fits. <a href="/">Show all</a>` : "None yet."}</p>`}`);
}
