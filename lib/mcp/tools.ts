import "server-only";

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { REPORTS } from "@/lib/reports/catalogue";
import { createT, type T } from "@/lib/labels/format";
import { messageFor } from "@/lib/server/errors";
import { businessDate } from "@/lib/time/clock";
import { textResult, type ToolDescriptor, type ToolResult } from "./protocol";
import { scrubForAi } from "./scrub";

/**
 * The AI connector's tools (v8.1 §22.3). Each tool runs as the signed-in user through
 * the token's own database client, and calls the same database functions the screens call,
 * so the role's permissions, {location} limits, the {organisation}'s walls, validation, undo
 * and audit all apply unchanged. Names are neutral keys; titles and descriptions use the
 * tenant's own words. Output is scrubbed like an export: no visitor names, no mobile numbers.
 */

export interface ToolContext {
  db: SupabaseClient; t: T;
  locations: { id: string; code: string; name: string; time_zone: string; day_start_hour: number }[];
  currentLocationId: string | null;
}

/** What the tool did, for AI Activity (§22.7): plain words, never personal data. */
export interface ToolOutcome { result: ToolResult; action: string; changed: boolean; refused: boolean; recordType?: string; recordId?: string; link?: string;
  /** A fault of QuDesk itself: which function and the database's code, for Sentry. */
  fault?: string }

class Refused extends Error {
  constructor(public code: string, public text?: string, public fault?: string) { super(code); }
}

const str = (v: unknown, max = 80) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

function pickLocation(ctx: ToolContext, raw: unknown) {
  const want = str(raw).toLowerCase();
  const loc = want
    ? ctx.locations.find((l) => l.id === want || l.code.toLowerCase() === want || l.name.toLowerCase() === want)
    : ctx.locations.find((l) => l.id === ctx.currentLocationId) ?? ctx.locations[0];
  if (!loc) throw new Refused("location_forbidden");
  return loc;
}

async function call<D = unknown>(ctx: ToolContext, fn: string, args: Record<string, unknown>): Promise<D> {
  const { data, error } = await ctx.db.rpc(fn, args);
  if (error) {
    const m = /^QD:([a-z_]+)/.exec(error.message ?? "");
    throw m ? new Refused(m[1]!) : new Refused("unexpected", undefined, `${fn} ${error.code || "no answer"}`);
  }
  return data as D;
}

const LOCATION_ARG = (t: T) => ({ type: "string", description: t("The {location}: its code, name or id. Leave out for the default {location}.") });
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

interface ToolDef {
  name: string;
  describe: (t: T) => { title: string; description: string; properties: Record<string, unknown>; required?: string[] };
  annotations: ToolDescriptor["annotations"];
  run: (ctx: ToolContext, a: Record<string, unknown>) => Promise<Omit<ToolOutcome, "refused">>;
}

const TOOLS: ToolDef[] = [
  {
    name: "my_access",
    describe: (t) => ({
      title: "Who am I in QuDesk",
      description: t("Your name, role, {organisation} and the {location_plural} you can use. Start here to learn the {location} codes the other tools take."),
      properties: {},
    }),
    annotations: READ,
    run: async (ctx) => {
      const state = await call<Record<string, unknown>>(ctx, "my_ai_state", {});
      const data = {
        name: state.user_name, role: state.role_name, organisation: state.organisation,
        locations: ctx.locations.map((l) => ({ code: l.code, name: l.name, id: l.id })),
        words: Object.fromEntries((["location", "counter", "provider", "person", "token", "booking", "visit"] as const).map((k) => [k, ctx.t.word(k)])),
      };
      return { result: textResult(JSON.stringify(data), data), action: "Viewed own access", changed: false };
    },
  },
  {
    name: "today_summary",
    describe: (t) => ({
      title: t("Today at a {location}"),
      description: t("The day so far at one {location}: {visit_plural}, served, waiting, median and mean wait, and each {provider}'s progress. Same figures as the Today screen."),
      properties: { location: LOCATION_ARG(t) },
    }),
    annotations: READ,
    run: async (ctx, a) => {
      const loc = pickLocation(ctx, a.location);
      const data = scrubForAi(await call(ctx, "today_summary", { p_location_id: loc.id })) as Record<string, unknown>;
      return { result: textResult(JSON.stringify(data), data), action: ctx.t("Viewed Today for {name}", { name: loc.name }), changed: false,
        recordType: "location", recordId: loc.id, link: "/today" };
    },
  },
  {
    name: "live_view",
    describe: (t) => ({
      title: "Live view",
      description: t("Every {queue} and {hall} at one {location} right now: who is being served (by {token} number), how many wait and for how long."),
      properties: { location: LOCATION_ARG(t) },
    }),
    annotations: READ,
    run: async (ctx, a) => {
      const loc = pickLocation(ctx, a.location);
      const data = scrubForAi(await call(ctx, "live_view", { p_location_id: loc.id })) as Record<string, unknown>;
      return { result: textResult(JSON.stringify(data), data), action: ctx.t("Viewed the live view for {name}", { name: loc.name }), changed: false,
        recordType: "location", recordId: loc.id, link: "/live" };
    },
  },
  {
    name: "list_bookings",
    describe: (t) => ({
      title: t("{Booking_plural} for a day"),
      description: t("The {booking_plural} at one {location} on one day, with reference, {provider}, the hours of the {shift} and status. {Person} names and mobile numbers are never shared with an AI app."),
      properties: { location: LOCATION_ARG(t), date: { type: "string", description: "The day, as YYYY-MM-DD. Leave out for today." } },
    }),
    annotations: READ,
    run: async (ctx, a) => {
      const loc = pickLocation(ctx, a.location);
      const date = isDate(str(a.date)) ? str(a.date) : businessDate(new Date(), loc.time_zone, loc.day_start_hour);
      const data = scrubForAi(await call(ctx, "bookings_for_day", { p_location_id: loc.id, p_date: date })) as Record<string, unknown>;
      return { result: textResult(JSON.stringify(data), data), action: ctx.t("Viewed {booking_plural} for {date} at {name}", { date, name: loc.name }), changed: false,
        recordType: "location", recordId: loc.id, link: `/bookings?date=${date}` };
    },
  },
  {
    name: "find_token",
    describe: (t) => ({
      title: t("Find a {token}"),
      description: t("Look up a {token} number of today, or a {booking} reference from 90 days ago on, at one {location}: its state, {provider} and times."),
      properties: { location: LOCATION_ARG(t), query: { type: "string", description: t("The {token} number or {booking} reference.") } },
      required: ["query"],
    }),
    annotations: READ,
    run: async (ctx, a) => {
      const loc = pickLocation(ctx, a.location);
      const q = str(a.query, 30);
      if (!REFERENCE.test(q)) throw new Refused("invalid_request", ctx.t("Give a {token} number or a {booking} reference."));
      const byNumber = /^([A-Za-z]-?)?\d{1,5}$/.test(q);
      const token = byNumber ? await call<{ token: string } | null>(ctx, "find_token", { p_location_id: loc.id, p_q: q }) : null;
      const booking = await findBooking(ctx, loc.id, q, true).catch((e: unknown) => {
        if (byNumber && e instanceof Refused && e.code === "forbidden") return null; // it was a number; bookings are not for this role
        throw e;
      });
      if (token) {
        // A company may choose references that are only a number, so one number can be both.
        const data = { result: scrubForAi(token), ...(booking ? { booking: scrubForAi(booking) } : {}) };
        return { result: textResult(JSON.stringify(booking ? data : data.result), data), action: ctx.t("Looked up {token} {number}", { number: token.token }), changed: false,
          recordType: "token", recordId: token.token };
      }
      if (!booking) throw new Refused("not_found", ctx.t("No {token} and no {booking} like that at this {location}."));
      const data = scrubForAi(booking) as Record<string, unknown>;
      return { result: textResult(JSON.stringify(data), { result: data }), action: ctx.t("Looked up {booking} {ref}", { ref: booking.reference }), changed: false,
        recordType: "booking", recordId: booking.id };
    },
  },
  {
    name: "run_report",
    describe: (t) => ({
      title: "Run a report",
      description: t("One QuDesk report for one or every {location}, over today, 7 days, 4 weeks or 3 months, or from and to dates. Time figures show the median first, then the mean. Reports: {list}.",
        { list: REPORTS.map((r) => `${r.id} (${t(r.title)})`).join(", ") }),
      properties: {
        report: { type: "string", enum: REPORTS.map((r) => r.id) },
        location: { type: "string", description: t("A {location} code, name or id, or \"all\". Leave out for the default {location}.") },
        period: { type: "string", enum: ["today", "7d", "4w", "3m"] },
        from: { type: "string", description: "YYYY-MM-DD, with to" }, to: { type: "string", description: "YYYY-MM-DD, with from" },
      },
      required: ["report"],
    }),
    annotations: READ,
    run: async (ctx, a) => {
      const def = REPORTS.find((r) => r.id === str(a.report));
      if (!def) throw new Refused("invalid_request", "Pick one of the listed reports.");
      const ids = str(a.location).toLowerCase() === "all" ? ctx.locations.map((l) => l.id) : [pickLocation(ctx, a.location).id];
      const p: Record<string, unknown> = { location_ids: ids, split: "none", group_by_location: ids.length > 1 };
      const from = str(a.from), to = str(a.to);
      if (isDate(from) && isDate(to)) Object.assign(p, { from, to });
      else p.period = ["today", "7d", "4w", "3m"].includes(str(a.period)) ? str(a.period) : "4w";
      const data = scrubForAi(await call(ctx, "report_run", { p_report: def.id, p })) as Record<string, unknown>;
      return { result: textResult(JSON.stringify(data), data), action: ctx.t("Ran the {name} report", { name: ctx.t(def.title) }), changed: false,
        recordType: "report", recordId: def.id, link: `/reports/${def.id}` };
    },
  },
  {
    name: "check_in",
    describe: (t) => ({
      title: t("Check in a {booking}"),
      description: t("Check in a {booking} that has arrived, by its reference, and issue its {token}. The same as Check in at the front desk."),
      properties: { location: LOCATION_ARG(t), reference: { type: "string", description: t("The {booking} reference.") } },
      required: ["reference"],
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (ctx, a) => {
      const loc = pickLocation(ctx, a.location);
      const booking = await bookingByRef(ctx, loc.id, str(a.reference, 30));
      const data = scrubForAi(await call(ctx, "check_in", { p_client_event_id: randomUUID(), p_booking_id: booking.id, p: {} })) as Record<string, unknown>;
      return { result: textResult(JSON.stringify(data), data), action: ctx.t("Checked in {booking} {ref}", { ref: booking.reference }), changed: true,
        recordType: "booking", recordId: booking.id };
    },
  },
  {
    name: "cancel_booking",
    describe: (t) => ({
      title: t("Cancel a {booking}"),
      description: t("Cancel a {booking} by its reference. Call once without confirm to see what will be cancelled; ask the person, then call again with confirm true. It can be undone in QuDesk within 60 seconds."),
      properties: {
        location: LOCATION_ARG(t), reference: { type: "string", description: t("The {booking} reference.") },
        reason: { type: "string", minLength: 3, description: "Why, in a few words. Needed. No names or numbers of people." }, confirm: { type: "boolean", description: "True only after the person agreed." },
      },
      required: ["reference", "reason"],
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: async (ctx, a) => {
      const loc = pickLocation(ctx, a.location);
      const reason = str(a.reason, 200);
      if (reason.length < 3) throw new Refused("reason_required", ctx.t("Ask the person for the reason, then call cancel_booking again with it."));
      const booking = await bookingByRef(ctx, loc.id, str(a.reference, 30));
      if (a.confirm !== true) {
        const preview = { will_cancel: { reference: booking.reference, provider: booking.provider_name, from: booking.starts_at, to: booking.ends_at }, confirm_needed: true };
        return { result: textResult(ctx.t("Ask the person to confirm, then call cancel_booking again with confirm true. {json}", { json: JSON.stringify(preview) }), preview),
          action: ctx.t("Asked to confirm cancelling {booking} {ref}", { ref: booking.reference }), changed: false, recordType: "booking", recordId: booking.id };
      }
      const data = scrubForAi(await call(ctx, "cancel_booking", { p_client_event_id: randomUUID(), p_booking_id: booking.id, p_reason: reason })) as Record<string, unknown>;
      return { result: textResult(JSON.stringify(data), data), action: ctx.t("Cancelled {booking} {ref}", { ref: booking.reference }), changed: true,
        recordType: "booking", recordId: booking.id };
    },
  },
];

interface FoundBooking { id: string; reference: string; provider_name?: string; starts_at?: string; ends_at?: string }
const REFERENCE = /^[A-Za-z0-9-]{1,30}$/;

/** Only by the whole reference: the search of the screen also finds names and numbers. A reference comes back every year, so today and later go first. */
async function findBooking(ctx: ToolContext, locationId: string, ref: string, past = false): Promise<FoundBooking | null> {
  const from = async (day: string | null) => (await call<FoundBooking[]>(ctx, "search_bookings", { p_location_id: locationId, p_q: ref, p_from: day }))
    .filter((r) => r.reference?.toLowerCase() === ref.toLowerCase());
  const coming = (await from(null))[0];
  if (coming || !past) return coming ?? null;
  return (await from(new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10))).at(-1) ?? null;
}

async function bookingByRef(ctx: ToolContext, locationId: string, ref: string): Promise<FoundBooking> {
  if (!REFERENCE.test(ref)) throw new Refused("invalid_request", ctx.t("Give the {booking} reference."));
  const hit = await findBooking(ctx, locationId, ref);
  if (!hit) throw new Refused("not_found", ctx.t("No {booking} with that reference at this {location}."));
  return hit;
}

export function toolDescriptors(t: T): ToolDescriptor[] {
  return TOOLS.map((d) => {
    const x = d.describe(t);
    return {
      name: d.name, title: x.title, description: x.description, annotations: d.annotations,
      inputSchema: { type: "object", properties: x.properties, ...(x.required ? { required: x.required } : {}), additionalProperties: false },
    };
  });
}

export const isWriteTool = (name: string) => !TOOLS.find((d) => d.name === name)?.annotations.readOnlyHint;

/** Runs one tool. A refusal comes back as a tool error in plain words, never an error code. */
export async function runTool(ctx: ToolContext, name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  const def = TOOLS.find((d) => d.name === name)!;
  try {
    return { ...(await def.run(ctx, args)), refused: false };
  } catch (e) {
    const code = e instanceof Refused ? e.code : "unexpected";
    if (code === "ai_access_ended" || code === "not_signed_in" || code === "session_ended") throw e;
    const text = e instanceof Refused && e.text ? e.text : ctx.t(messageFor(code));
    return { result: textResult(text, undefined, true), action: ctx.t("Refused: {what}", { what: def.name.replace(/_/g, " ") }), changed: isWriteTool(name), refused: true,
      ...(e instanceof Refused ? (e.fault ? { fault: e.fault } : {}) : { fault: `${name} ${e instanceof Error ? e.name : "failed"}` }) };
  }
}

export { Refused, createT };
