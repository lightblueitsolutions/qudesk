import { randomUUID } from "node:crypto";
import { businessDate } from "@/lib/time/clock";
import { TIME_ZONES } from "@/lib/time/zones";
import { field, type Ctx } from "./context";
import { dateOr, termEnd, uuidOr } from "./format";
import { html, t } from "./html";
import { error, freshStep, input } from "./page";
import type { Plan } from "./plans";
import { go, show } from "./respond";
import { change } from "./step";

/** Adds an organisation with its first branch, its first term and its Super Admin, all or nothing (v8.1 §2.5). */
export async function addPage(c: Ctx, wrong: string | null = null): Promise<Response> {
  const plans = (await c.as<Plan[]>("console_plans")).filter((p) => p.active);
  const title = t("Add {organisation}");
  if (!plans.length) return show(c, title, html`<p>${t("An {organisation} needs a plan, and there is none to choose yet.")}</p><p><a href="/plans/new">Create a plan</a></p>`);
  const v = (k: string, otherwise = "") => (wrong ? field(c, k) : otherwise);
  const today = businessDate(new Date(c.deps.now()), "Asia/Kolkata", 0);
  return show(c, title, html`${error(wrong)}<form method="post" action="/add"><input type="hidden" name="cid" value="${randomUUID()}">
<h2>${t("{Organisation}")}</h2>
${input("name", "Name", { value: v("name"), attrs: html`maxlength="120"` })}
${input("slug", "Name in web links", { value: v("slug"), hint: t("Small letters, digits and hyphens, such as north-centre. {Person_plural} see it in their link."), attrs: html`pattern="[a-z0-9]([a-z0-9\\-]{0,38}[a-z0-9])?" maxlength="40" autocapitalize="none" spellcheck="false" autocomplete="off"` })}
<label for="time_zone">Time zone</label><select id="time_zone" name="time_zone">${TIME_ZONES.map((z) => html`<option value="${z}"${v("time_zone", "Asia/Kolkata") === z && " selected"}>${z}</option>`)}</select>
${input("country", "Country", { value: v("country", "IN"), hint: "2 letters.", attrs: html`maxlength="2" pattern="[A-Za-z]{2}" autocapitalize="characters"` })}
${input("country_code", "Phone country code", { value: v("country_code", "+91"), attrs: html`maxlength="5" pattern="\\+[1-9][0-9]{0,3}"` })}
<h2>Plan</h2><label for="plan">Plan</label><select id="plan" name="plan">${plans.map((p) => html`<option value="${p.id}"${v("plan") === p.id && " selected"}>${p.name}</option>`)}</select>
${input("term_start", "First day of the term", { type: "date", value: v("term_start", today) })}${input("term_end", "Last day of the term", { type: "date", value: v("term_end", termEnd(today, 1)) })}
<h2>${t("First {location}")}</h2>
${input("location_word", "What they call a branch", { value: v("location_word"), required: false, hint: t("Left empty: {Location}. They can change it later."), attrs: html`maxlength="30"` })}
${input("location_word_plural", "More than one", { value: v("location_word_plural"), required: false, attrs: html`maxlength="30"` })}
${input("location_name", "Name", { value: v("location_name"), attrs: html`maxlength="120"` })}
${input("location_code", "ID", { value: v("location_code"), required: false, hint: "1 to 15 capital letters, digits, hyphens or dots. Left empty: 01.", attrs: html`maxlength="15"` })}
${input("location_phone", "Phone number", { type: "tel", value: v("location_phone"), hint: "With the country code, such as +91 484 000 0000.", attrs: html`maxlength="20" autocomplete="off"` })}
${input("location_email", "Email", { type: "email", value: v("location_email"), attrs: html`maxlength="254" autocomplete="off"` })}
<h2>Super Admin</h2>
${input("admin_name", "Full name", { value: v("admin_name"), attrs: html`maxlength="120" autocomplete="off"` })}
${input("admin_username", "Username", { value: v("admin_username"), attrs: html`maxlength="30" autocapitalize="none" spellcheck="false" autocomplete="off"` })}
${input("admin_email", "Email", { type: "email", value: v("admin_email"), hint: "Their sign-in codes go there, so they must be able to open it.", attrs: html`maxlength="254" autocomplete="off"` })}
${input("admin_phone", "Mobile", { type: "tel", value: v("admin_phone"), required: false, hint: "With the country code, such as +91 98765 43210. Can stay empty.", attrs: html`maxlength="20" autocomplete="off"` })}
${freshStep(c)}<button>${title}</button></form><p><a href="/">Back</a></p>`, { status: wrong ? 400 : 200 });
}

export async function add(c: Ctx): Promise<Response> {
  const f = (k: string) => field(c, k).trim();
  if (f("location_word") && !f("location_word_plural")) return addPage(c, "Also type their word for more than one.");
  let org = "";
  const wrong = await change(c, async () => {
    const r = await c.as<{ org_number: string }>("console_create_organisation", { p_client_event_id: uuidOr(field(c, "cid")), p: {
      name: f("name"), slug: f("slug").toLowerCase(), plan_id: uuidOr(f("plan")), term_start: dateOr(f("term_start")), term_end: dateOr(f("term_end")), time_zone: f("time_zone"),
      country: f("country").toUpperCase(), country_code: f("country_code"), location_word: f("location_word"), location_word_plural: f("location_word_plural"),
      location: { name: f("location_name"), location_code: f("location_code").toUpperCase(), phone: f("location_phone").replace(/[^\d+]/g, ""), email: f("location_email").toLowerCase() },
      admin: { username: f("admin_username").toLowerCase(), full_name: f("admin_name"), email: f("admin_email").toLowerCase(), phone: f("admin_phone").replace(/[^\d+]/g, "") || null },
    } });
    org = r.org_number;
  });
  if (wrong) return addPage(c, wrong);
  c.deps.newSignIn();
  return go(c, `/o/${org}?done=added`);
}
