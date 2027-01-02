import { randomUUID } from "node:crypto";
import { field, type Ctx } from "./context";
import { money, uuidOr } from "./format";
import { html, t } from "./html";
import { error, freshStep, input, said } from "./page";
import { go, show } from "./respond";
import { change } from "./step";

/** Plans: the price for one branch a month and what it includes for each branch. */
export interface Plan { id: string; name: string; price: number; currency: string; users: number; counters: number; displays: number; ai: boolean; active: boolean; organisations: number }
const DONE: Record<string, string> = { added: "The plan is added. It can be chosen now.", saved: "The plan is saved. What it includes counts at once for everybody on it." };
const NUMBERS = [["users", "{User_plural}"], ["counters", "{Counter_plural}"], ["displays", "{Counter_type.display_plural}"]] as const;

function planForm(c: Ctx, plan: Plan | null, wrong: string | null) {
  const v = (k: string, otherwise: string | number | undefined) => (wrong ? field(c, k) : String(otherwise ?? ""));
  const ticked = (k: string, otherwise: boolean) => (wrong ? field(c, k) === "on" : otherwise) && " checked";
  return html`${error(wrong)}<form method="post" action="${plan ? `/plans/${plan.id}` : "/plans/new"}"><input type="hidden" name="cid" value="${randomUUID()}">
${input("name", "Name", { value: v("name", plan?.name), attrs: html`maxlength="60"` })}
${input("price", t("Price for one {location} a month, without GST"), { value: v("price", plan?.price), attrs: html`inputmode="decimal" maxlength="13" autocomplete="off"` })}
${input("currency", "Currency", { value: v("currency", plan?.currency ?? "INR"), attrs: html`maxlength="3" autocapitalize="characters"` })}
<fieldset><legend>${t("Included for each {location}")}</legend>${NUMBERS.map(([k, w]) => input(k, t(w), { type: "number", value: v(k, plan?.[k]), attrs: html`min="0" max="100000" step="1"` }))}</fieldset>
<label class="tick"><input type="checkbox" name="ai"${ticked("ai", plan?.ai ?? false)}> Includes the AI connection</label>
${plan && html`<label class="tick"><input type="checkbox" name="active"${ticked("active", plan.active)}> ${t("Can be chosen. Without this tick, every {organisation} on it stays on it, and nobody new can get it.")}</label>`}
${freshStep(c)}<button>${plan ? "Save" : "Add plan"}</button></form>`;
}

export async function plansPage(c: Ctx): Promise<Response> {
  const plans = await c.as<Plan[]>("console_plans");
  const heads = ["Name", t("Price for one {location} a month"), ...NUMBERS.map(([, w]) => t(`${w} included`)), "AI connection", t("{Organisation_plural}"), "Can be chosen"];
  return show(c, "Plans", html`${said(DONE[c.query.get("done") ?? ""])}
${plans.length ? html`<p>${t("What is included is for each {location}.")}</p><div class="box"><table><thead><tr>${heads.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead><tbody>
${plans.map((p) => html`<tr><td><a href="/plans/${p.id}">${p.name}</a></td><td>${money(p.price, p.currency)}</td><td>${p.users}</td><td>${p.counters}</td><td>${p.displays}</td><td>${p.ai ? "Yes" : "No"}</td><td>${p.organisations}</td><td>${p.active ? "Yes" : "No"}</td></tr>`)}</tbody></table></div>` : html`<p>There is no plan yet.</p>`}
<p><a href="/plans/new">Add a plan</a></p>`);
}

export async function planPage(c: Ctx, wrong: string | null = null): Promise<Response> {
  const id = c.params[0]!;
  const plan = id === "new" ? null : (await c.as<Plan[]>("console_plans")).find((p) => p.id === id);
  if (plan === undefined) return show(c, "Not found", html`<p>There is no such plan. <a href="/plans">Back</a></p>`, { status: 404 });
  return show(c, plan ? plan.name : "Add a plan", html`${planForm(c, plan, wrong)}<p><a href="/plans">Back</a></p>`, { status: wrong ? 400 : 200 });
}

export async function savePlan(c: Ctx): Promise<Response> {
  const id = c.params[0]!;
  const clean = (k: string) => field(c, k).replace(/[,\s]/g, "");
  const wrong = await change(c, () => c.as("console_save_plan", { p_client_event_id: uuidOr(field(c, "cid")), p: {
    id: id === "new" ? null : id, name: field(c, "name"), price: clean("price"), currency: clean("currency").toUpperCase(), users: clean("users"), counters: clean("counters"), displays: clean("displays"),
    ai: field(c, "ai") === "on", active: field(c, "active") === "on",
  } }));
  return wrong ? planPage(c, wrong) : go(c, `/plans?done=${id === "new" ? "added" : "saved"}`);
}
