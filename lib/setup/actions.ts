"use server";

import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { messageFor } from "@/lib/server/errors";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";
import { readUpload } from "@/lib/server/upload";
import { parseShiftSheet } from "@/lib/shifts/sheet";
import { pickedSchema } from "@/lib/reasons/schema";
import { REASON_TYPES } from "@/lib/reasons/types";
import { appliesFrom } from "@/lib/settings/applies";
import { saveRecordSettings } from "./record-settings";
import type { ActionState } from "@/lib/admin/actions";

/**
 * Branch setup actions (phase 2). Each record kind declares its fields; the action
 * validates them with Zod and calls the record's one database function, which checks the
 * permission and branch again, validates, writes and audits (06 §2).
 */

const uuid = z.uuid();
const cidOf = (f: FormData) => {
  const v = uuid.safeParse(f.get("cid"));
  return v.success ? v.data : randomUUID();
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? String(f.get(k)).trim() : "");
const failed = (code: string) => failWith(code);

type FieldKind = "text" | "note" | "int" | "bool" | "uuid" | "uuids" | "languages" | "time" | "date" | "cap" | "block" | "applies" | "enum";
interface RecordSpec {
  save: string;
  remove?: string;
  idArg: string;
  removeArg?: string;
  byLocation: boolean;
  path: string;
  fields: Record<string, FieldKind | { kind: "enum"; options: readonly string[] }>;
}

const SPECS = {
  hall: { save: "save_hall", remove: "delete_hall", idArg: "p_hall_id", byLocation: true, path: "/settings/halls", fields: { name: "text", seats: "int", operator_ids: "uuids" } },
  counter: {
    save: "save_counter", remove: "delete_counter", idArg: "p_counter_id", byLocation: true, path: "/settings/counters",
    fields: { name: "text", number: "int", type: { kind: "enum", options: ["front_desk", "service", "touchpoint", "pipeline"] }, default_hall_id: "uuid", call_by: { kind: "enum", options: ["provider", "operator", "both"] }, user_ids: "uuids" },
  },
  provider: {
    save: "save_provider", remove: "delete_provider", idArg: "p_provider_id", byLocation: false, path: "/settings/providers",
    fields: { name: "text", target_minutes: "int", display_prefix: "text", user_id: "uuid", location_ids: "uuids" },
  },
  display: {
    save: "save_display", remove: "delete_display", idArg: "p_display_id", byLocation: true, path: "/settings/displays",
    fields: { name: "text", layout: { kind: "enum", options: ["calls_next_five", "columns_per_counter", "calls_only", "pipeline_board"] }, privacy: { kind: "enum", options: ["tokens_only", "masked_names"] }, voice_repeat: "int", hide_first_stage: "bool", counter_ids: "uuids", voice_languages: "languages", announcement: "note" },
  },
  booking_link: { save: "save_booking_link", remove: "delete_booking_link", idArg: "p_link_id", byLocation: true, path: "/settings/booking-links", fields: { label: "text", provider_id: "uuid", active: "bool", expires_on: "date" } },
  tag: { save: "save_tag", remove: "delete_tag", idArg: "p_tag_id", byLocation: false, path: "/settings/tags", fields: { name: "text", colour: { kind: "enum", options: ["red", "amber", "blue", "green", "violet", "teal", "brown", "grey"] }, applies: "applies" } },
  reason: { save: "save_reason", remove: "delete_reason", idArg: "p_reason_id", byLocation: false, path: "/settings/reasons", fields: { type: { kind: "enum", options: REASON_TYPES.map((t) => t.key) }, name: "text", needs_note: "bool", sort: "int", applies: "applies" } },
  shift: {
    save: "save_shift", remove: "cancel_shift", idArg: "p_shift_id", byLocation: true, path: "/shifts",
    fields: { date: "date", start: "time", end: "time", counter_id: "uuid", provider_id: "uuid", hall_id: "uuid", prebook_cap: "cap", prebook_block: "block", walkin_cap: "cap", walkin_block: "block", online_cap: "cap", online_block: "block", overrun_minutes: "int" },
  },
  shift_pattern: {
    save: "save_shift_pattern", remove: "delete_shift_pattern", idArg: "p_pattern_id", byLocation: true, path: "/settings/shift-patterns",
    fields: { provider_id: "uuid", counter_id: "uuid", hall_id: "uuid", weekday: "int", start: "time", end: "time", prebook_cap: "cap", prebook_block: "block", walkin_cap: "cap", walkin_block: "block", online_cap: "cap", online_block: "block", overrun_minutes: "int", valid_from: "date", valid_to: "date" },
  },
} satisfies Record<string, RecordSpec>;
export type RecordKind = keyof typeof SPECS;

const SCHEMA: Record<FieldKind, z.ZodType> = {
  text: z.string().max(120),
  note: z.string().max(140),
  int: z.union([z.literal(""), z.string().regex(/^\d{1,4}$/)]),
  bool: z.boolean(),
  uuid: z.union([z.literal(""), uuid]),
  uuids: z.array(uuid).max(500),
  languages: z.array(z.enum(["en", "ml"])).max(10),
  time: z.string().regex(/^(\d{1,2})(:\d{2})?\s*(am|pm)?$/i),
  date: z.union([z.literal(""), z.iso.date()]),
  cap: z.union([z.literal(""), z.string().regex(/^\d{1,3}$/)]),
  block: z.enum(["hard", "soft"]),
  applies: z.any(), // read whole by appliesFrom
  enum: z.string(),
};

function payload(spec: RecordSpec, f: FormData): { ok: true; p: Record<string, unknown> } | { ok: false } {
  const p: Record<string, unknown> = {};
  for (const [name, def] of Object.entries(spec.fields)) {
    const kind = typeof def === "string" ? def : def.kind;
    let value: unknown;
    if (kind === "applies") {
      if (!f.has("applies")) continue;
      const to = appliesFrom(f);
      if (!to) return { ok: false };
      Object.assign(p, to);
      continue;
    }
    if (kind === "bool") { if (!f.has(name)) continue; value = f.getAll(name).some((v) => v === "on" || v === "true"); }
    else if (kind === "uuids" || kind === "languages") {
      if (!f.has(`${name}__present`)) continue; // the form did not show this list
      value = f.getAll(name).map(String).filter(Boolean);
    } else if (!f.has(name)) continue;
    else value = str(f, name);
    if (typeof def !== "string" && !(def.options as readonly string[]).includes(String(value))) return { ok: false };
    if (!SCHEMA[kind].safeParse(value).success) return { ok: false };
    p[name] = kind === "int" ? (value === "" ? null : Number(value)) : kind === "uuid" ? (value || null) : value;
  }
  return { ok: true, p };
}

export async function saveRecordAction(kind: RecordKind, _: ActionState, f: FormData): Promise<ActionState> {
  const spec: RecordSpec = SPECS[kind];
  const body = payload(spec, f);
  if (!body.ok) return failed("invalid_setting");
  const id = str(f, "id") || null;
  if (id && !uuid.safeParse(id).success) return failed("not_found");
  const args: Record<string, unknown> = { p_client_event_id: cidOf(f), [spec.idArg]: id, p: body.p };
  if (spec.byLocation) args.p_location_id = str(f, "location_id");
  const r = await rpc<{ id?: string }>(spec.save, args);
  if (!r.ok) return failed(r.code);
  // A front desk's waiting areas (D-0139), sent only when the form showed the list.
  if (kind === "counter" && f.has("desk_hall_ids__present")) {
    const counterId = id ?? r.data?.id;
    const halls = z.array(uuid).max(100).safeParse(f.getAll("desk_hall_ids").map(String));
    if (!halls.success) return failed("invalid_setting");
    if (counterId) {
      const h = await rpc("set_counter_halls", { p_client_event_id: randomUUID(), p_counter_id: counterId, p_hall_ids: halls.data });
      if (!h.ok) return failed(h.code);
    }
  }
  const saved = id ?? r.data?.id;
  if (saved && (kind === "counter" || kind === "provider" || kind === "display")) {
    const code = await saveRecordSettings(kind, saved, f);
    if (code) return failed(code);
  }
  revalidatePath(spec.path);
  if (spec.path === "/settings/shift-patterns") revalidatePath("/shifts");
  return { ok: true, at: Date.now() };
}

export async function deleteRecordAction(kind: RecordKind, _: ActionState, f: FormData): Promise<ActionState> {
  const spec: RecordSpec = SPECS[kind];
  if (!spec.remove) return failed("forbidden");
  const id = str(f, "id");
  if (!uuid.safeParse(id).success) return failed("not_found");
  const args: Record<string, unknown> = { p_client_event_id: cidOf(f), [kind === "shift" ? "p_shift_id" : spec.idArg]: id };
  if (kind === "shift") {
    const why = pickedSchema.safeParse({ id: str(f, "reason_id") || null, note: str(f, "reason") });
    if (!why.success) return failed("reason_required");
    args.p_reason = why.data.note;
    args.p_reason_id = why.data.id;
  }
  const r = await rpc(spec.remove, args);
  if (!r.ok) return failed(r.code);
  revalidatePath(spec.path);
  return { ok: true, at: Date.now() };
}

// ---------------------------------------------------------------- pipelines (stage rows)

export async function savePipelineAction(_: ActionState, f: FormData): Promise<ActionState> {
  const stages = [1, 2, 3, 4, 5]
    .map((i) => ({ name: str(f, `stage_${i}_name`), counter_id: str(f, `stage_${i}_cid`) || null }))
    .filter((s) => s.name);
  const parsed = z.object({
    name: z.string().min(1).max(60),
    capacity: z.union([z.literal(""), z.string().regex(/^\d{1,4}$/)]),
    stages: z.array(z.object({ name: z.string().max(40), counter_id: uuid.nullable() })).min(2).max(5),
    entry: z.array(uuid).max(100),
  }).safeParse({ name: str(f, "name"), capacity: str(f, "capacity"), stages, entry: f.getAll("entry_counter_ids").map(String) });
  if (!parsed.success) return failed(stages.length < 2 || stages.length > 5 ? "invalid_stage_count" : "invalid_name");
  const r = await rpc<{ id?: string }>("save_pipeline", {
    p_client_event_id: cidOf(f), p_location_id: str(f, "location_id"), p_pipeline_id: str(f, "id") || null,
    p: { name: parsed.data.name, capacity: parsed.data.capacity ? Number(parsed.data.capacity) : null, stages: parsed.data.stages, entry_counter_ids: parsed.data.entry },
  });
  if (!r.ok) return failed(r.code);
  const saved = str(f, "id") || r.data?.id;
  const code = saved ? await saveRecordSettings("pipeline", saved, f) : null;
  if (code) return failed(code);
  revalidatePath("/settings/pipelines");
  return { ok: true, at: Date.now() };
}

export async function deletePipelineAction(_: ActionState, f: FormData): Promise<ActionState> {
  const r = await rpc("delete_pipeline", { p_client_event_id: cidOf(f), p_pipeline_id: str(f, "id") });
  if (!r.ok) return failed(r.code);
  revalidatePath("/settings/pipelines");
  return { ok: true, at: Date.now() };
}

// ---------------------------------------------------------------- displays (pairing)

export async function pairDisplayAction(_: ActionState, f: FormData): Promise<ActionState> {
  const code = str(f, "code").replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return failed("invalid_pairing_code");
  const r = await rpc("display_pair_confirm", { p_client_event_id: cidOf(f), p_display_id: str(f, "id"), p_code: code });
  if (!r.ok) return failed(r.code);
  revalidatePath("/settings/displays");
  return { ok: true, at: Date.now() };
}

export async function unpairDisplayAction(_: ActionState, f: FormData): Promise<ActionState> {
  const r = await rpc("display_unpair", { p_client_event_id: cidOf(f), p_display_id: str(f, "id") });
  if (!r.ok) return failed(r.code);
  revalidatePath("/settings/displays");
  return { ok: true, at: Date.now() };
}

// ---------------------------------------------------------------- shifts

export interface UploadState extends ActionState { problems?: { row: number; column: string | null; problem: string }[]; saved?: number }

export async function uploadShiftsAction(_: UploadState, f: FormData): Promise<UploadState> {
  const sheet = await readUpload(f.get("file"));
  if (!sheet.ok) return failed(sheet.code);
  const parsed = parseShiftSheet(sheet.table);
  if (!parsed.ok) return { ...(await failed(`upload_${parsed.problem}`)), problems: parsed.columns?.map((c) => ({ row: 1, column: c, problem: "missing_column" })) };
  const r = await rpc<{ ok: boolean; saved?: number; errors?: UploadState["problems"] }>("upload_shifts", {
    p_client_event_id: cidOf(f), p_location_id: str(f, "location_id"), p_rows: parsed.rows,
  });
  if (!r.ok) return failed(r.code);
  if (!r.data.ok) {
    // Sheet rows are counted from the header, so data row 1 is sheet row 2.
    return { ok: false, at: Date.now(), error: messageFor("upload_rejected"), problems: (r.data.errors ?? []).map((e) => ({ ...e, row: e.row + 1 })) };
  }
  revalidatePath("/shifts");
  return { ok: true, at: Date.now(), saved: r.data.saved };
}

export interface CopyState extends ActionState { copied?: number; skipped?: number }

export async function copyLastWeekAction(_: CopyState, f: FormData): Promise<CopyState> {
  const week = z.iso.date().safeParse(str(f, "week"));
  if (!week.success) return failed("invalid_date");
  const r = await rpc<{ copied: number; skipped: number }>("copy_last_week", { p_client_event_id: cidOf(f), p_location_id: str(f, "location_id"), p_week_start: week.data });
  if (!r.ok) return failed(r.code);
  revalidatePath("/shifts");
  return { ok: true, at: Date.now(), ...r.data };
}

// ---------------------------------------------------------------- staff assignments and today's counter

export async function setAssignmentsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const counters = z.array(uuid).max(500).safeParse(f.getAll("counter_ids").map(String));
  const halls = z.array(uuid).max(500).safeParse(f.getAll("hall_ids").map(String));
  if (!counters.success || !halls.success) return failed("invalid_setting");
  const r = await rpc("set_user_assignments", {
    p_client_event_id: cidOf(f), p_user_id: str(f, "user_id"), p_location_id: str(f, "location_id"),
    p_counter_ids: counters.data, p_hall_ids: halls.data,
  });
  if (!r.ok) return failed(r.code);
  revalidatePath("/settings/staff");
  return { ok: true, at: Date.now() };
}

/** Today's counter (03 §1.5): checked against my_counters, kept in a cookie for the session. */
export async function chooseCounterAction(_: ActionState, f: FormData): Promise<ActionState> {
  const counter = str(f, "counter_id");
  const location = str(f, "location_id");
  if (!uuid.safeParse(counter).success || !uuid.safeParse(location).success) return failed("invalid_counter");
  const r = await rpc<{ id: string }[]>("my_counters", { p_location_id: location });
  if (!r.ok) return failed(r.code);
  if (!r.data.some((c) => c.id === counter)) return failed("invalid_counter");
  (await cookies()).set("qd_counter", `${location}:${counter}`, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 16 });
  revalidatePath("/", "layout");
  return { ok: true, at: Date.now() };
}
