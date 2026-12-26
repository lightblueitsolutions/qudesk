import "server-only";

import { cache } from "react";
import { allRows, allRowsOf } from "@/lib/supabase/all-rows";
import { supabaseServer } from "@/lib/supabase/server";

/** Reads for the branch setup screens (phase 2). Row-level security scopes every one. */

export interface HallRow { id: string; name: string | null; seats: number; is_default: boolean }
export interface CounterRow { id: string; name: string; number: number; type: string; default_hall_id: string | null; call_by: string }
export interface ProviderRow { id: string; name: string; user_id: string | null; target_minutes: number; display_prefix: string | null }
export interface DisplayRow { id: string; name: string; layout: string; privacy: string; voice_repeat: number; hide_first_stage: boolean; paired_at: string | null; last_heartbeat_at: string | null; voice_languages: string[] | null; announcement: string | null }
export interface PipelineRow { id: string; name: string; capacity: number | null; current_version: number }
export interface StageRow { pipeline_id: string; version: number; position: number; name: string; counter_id: string | null }
export interface BookingLinkRow { id: string; label: string; /** The short code of before; null: only the long one. */ code: string | null; code_ends_at: string | null; provider_id: string | null; active: boolean; expires_at: string }
export interface TagRow { id: string; name: string; colour: string }
export interface ShiftRow {
  id: string; provider_id: string; counter_id: string; hall_id: string; business_date: string; starts_at: string; ends_at: string;
  prebook_cap: number | null; prebook_block: string; walkin_cap: number | null; walkin_block: string; online_cap: number | null; online_block: string;
  overrun_minutes: number; pattern_id: string | null;
}
export interface PatternRow {
  id: string; provider_id: string; counter_id: string; hall_id: string | null; weekday: number; start_time: string; end_time: string;
  caps: Record<string, string | number>; overrun_minutes: number; valid_from: string; valid_to: string | null;
}

export const listHalls = cache(async (location: string): Promise<HallRow[]> => {
  const db = await supabaseServer();
  return allRows<HallRow>((a, b) => db.from("halls").select("id, name, seats, is_default").eq("location_id", location).is("deleted_at", null).order("is_default", { ascending: false }).order("created_at").order("id").range(a, b));
});

export const listCounters = cache(async (location: string): Promise<CounterRow[]> => {
  const db = await supabaseServer();
  return allRows<CounterRow>((a, b) => db.from("counters").select("id, name, number, type, default_hall_id, call_by").eq("location_id", location).is("deleted_at", null).order("number").order("id").range(a, b));
});

export const counterStaff = cache(async (): Promise<Map<string, string[]>> => {
  const db = await supabaseServer();
  const data = await allRows<{ counter_id: string; user_id: string }>((a, b) => db.from("user_counters").select("counter_id, user_id").order("counter_id").order("user_id").range(a, b));
  const m = new Map<string, string[]>();
  for (const r of data) m.set(r.counter_id, [...(m.get(r.counter_id) ?? []), r.user_id]);
  return m;
});

export const userHalls = cache(async (): Promise<Map<string, string[]>> => {
  const db = await supabaseServer();
  const data = await allRows<{ hall_id: string; user_id: string }>((a, b) => db.from("user_halls").select("hall_id, user_id").order("hall_id").order("user_id").range(a, b));
  const m = new Map<string, string[]>();
  for (const r of data) m.set(r.user_id, [...(m.get(r.user_id) ?? []), r.hall_id]);
  return m;
});

/** Active users assigned to a location, for "who may work here" lists. */
export const locationUsers = cache(async (location: string): Promise<{ id: string; full_name: string }[]> => {
  const db = await supabaseServer();
  const ids = (await allRows<{ user_id: string }>((a, b) => db.from("user_locations").select("user_id").eq("location_id", location).order("user_id").range(a, b))).map((l) => l.user_id);
  if (!ids.length) return [];
  const people = await allRowsOf<{ id: string; full_name: string }>(ids, (part, a, b) => db.from("users").select("id, full_name").in("id", part).neq("status", "deactivated").order("full_name").order("id").range(a, b));
  return people.sort((a, b) => a.full_name.localeCompare(b.full_name) || a.id.localeCompare(b.id));
});

export const listProviders = cache(async (): Promise<{ rows: ProviderRow[]; locations: Map<string, string[]> }> => {
  const db = await supabaseServer();
  const [rows, links] = await Promise.all([
    allRows<ProviderRow>((a, b) => db.from("providers").select("id, name, user_id, target_minutes, display_prefix").is("deleted_at", null).order("name").order("id").range(a, b)),
    allRows<{ provider_id: string; location_id: string }>((a, b) => db.from("provider_locations").select("provider_id, location_id").order("provider_id").order("location_id").range(a, b)),
  ]);
  const locations = new Map<string, string[]>();
  for (const l of links) locations.set(l.provider_id, [...(locations.get(l.provider_id) ?? []), l.location_id]);
  return { rows, locations };
});

export const listDisplays = cache(async (location: string): Promise<{ rows: DisplayRow[]; counters: Map<string, string[]> }> => {
  const db = await supabaseServer();
  const rows = await allRows<DisplayRow>((a, b) => db.from("displays").select("id, name, layout, privacy, voice_repeat, hide_first_stage, paired_at, last_heartbeat_at, voice_languages, announcement").eq("location_id", location).is("deleted_at", null).order("name").order("id").range(a, b));
  const counters = new Map<string, string[]>();
  if (rows.length) {
    const links = await allRows<{ display_id: string; counter_id: string }>((a, b) => db.from("display_counters").select("display_id, counter_id").in("display_id", rows.map((r) => r.id)).order("display_id").order("counter_id").range(a, b));
    for (const l of links) counters.set(l.display_id, [...(counters.get(l.display_id) ?? []), l.counter_id]);
  }
  return { rows, counters };
});

/** The organisation's own voice recordings (live ones only). */
export const listVoiceClips = cache(async (): Promise<{ id: string; language: string; clip_key: string; storage_path: string }[]> => {
  const db = await supabaseServer();
  return allRows<{ id: string; language: string; clip_key: string; storage_path: string }>((a, b) => db.from("voice_clips").select("id, language, clip_key, storage_path").is("deleted_at", null).order("created_at", { ascending: false }).order("id").range(a, b));
});

export const listPipelines = cache(async (location: string): Promise<{ rows: PipelineRow[]; stages: StageRow[]; entry: Map<string, string[]> }> => {
  const db = await supabaseServer();
  const rows = await allRows<PipelineRow>((a, b) => db.from("pipelines").select("id, name, capacity, current_version").eq("location_id", location).is("deleted_at", null).order("name").order("id").range(a, b));
  if (!rows.length) return { rows, stages: [], entry: new Map() };
  const ids = rows.map((r) => r.id);
  const [versions, entries] = await Promise.all([
    allRows<{ id: string; pipeline_id: string; version: number }>((a, b) => db.from("pipeline_versions").select("id, pipeline_id, version").in("pipeline_id", ids).order("id").range(a, b)),
    allRows<{ pipeline_id: string; counter_id: string }>((a, b) => db.from("pipeline_entry_counters").select("pipeline_id, counter_id").in("pipeline_id", ids).order("pipeline_id").order("counter_id").range(a, b)),
  ]);
  const current = versions.filter((v) => rows.find((r) => r.id === v.pipeline_id)?.current_version === v.version);
  const stageRows = current.length
    ? await allRows<{ pipeline_version_id: string; position: number; name: string; counter_id: string | null }>((a, b) => db.from("pipeline_stages").select("pipeline_version_id, position, name, counter_id").in("pipeline_version_id", current.map((v) => v.id)).order("position").order("id").range(a, b))
    : [];
  const byVersion = new Map(current.map((v) => [v.id, v]));
  const stages = stageRows.map((s) => ({
    pipeline_id: byVersion.get(s.pipeline_version_id)!.pipeline_id, version: byVersion.get(s.pipeline_version_id)!.version, position: s.position, name: s.name, counter_id: s.counter_id,
  }));
  const entry = new Map<string, string[]>();
  for (const e of entries) entry.set(e.pipeline_id, [...(entry.get(e.pipeline_id) ?? []), e.counter_id]);
  return { rows, stages, entry };
});

export const listBookingLinks = cache(async (location: string): Promise<BookingLinkRow[]> => {
  const db = await supabaseServer();
  return allRows<BookingLinkRow>((a, b) => db.from("booking_links").select("id, label, code, code_ends_at, provider_id, active, expires_at").eq("location_id", location).is("deleted_at", null).order("created_at").order("id").range(a, b));
});

export const listTags = cache(async (): Promise<TagRow[]> => {
  const db = await supabaseServer();
  return allRows<TagRow>((a, b) => db.from("tags").select("id, name, colour").is("deleted_at", null).order("name").order("id").range(a, b));
});

export async function listShifts(location: string, from: string, to: string): Promise<ShiftRow[]> {
  const db = await supabaseServer();
  return allRows<ShiftRow>((a, b) => db.from("shifts")
    .select("id, provider_id, counter_id, hall_id, business_date, starts_at, ends_at, prebook_cap, prebook_block, walkin_cap, walkin_block, online_cap, online_block, overrun_minutes, pattern_id")
    .eq("location_id", location).eq("status", "active").gte("business_date", from).lte("business_date", to).order("starts_at").order("id").range(a, b));
}

export async function listPatterns(location: string): Promise<PatternRow[]> {
  const db = await supabaseServer();
  return allRows<PatternRow>((a, b) => db.from("shift_patterns").select("id, provider_id, counter_id, hall_id, weekday, start_time, end_time, caps, overrun_minutes, valid_from, valid_to")
    .eq("location_id", location).is("deleted_at", null).order("weekday").order("start_time").order("id").range(a, b));
}

export async function listClosedDates(location: string, from: string): Promise<{ date: string; reason: string }[]> {
  const db = await supabaseServer();
  return allRows<{ date: string; reason: string }>((a, b) => db.from("closed_dates").select("date, reason").eq("location_id", location).gte("date", from).order("date").range(a, b));
}

/** Modules switched off per user and {location} (D-0150), for the given users: user → location → modules. */
export async function userExclusions(ids: string[]): Promise<Map<string, Record<string, string[]>>> {
  const m = new Map<string, Record<string, string[]>>();
  if (!ids.length) return m;
  const db = await supabaseServer();
  const data = await allRowsOf<{ user_id: string; location_id: string; module_key: string }>(ids, (part, a, b) => db.from("user_location_module_exclusions").select("user_id, location_id, module_key").in("user_id", part).order("user_id").order("location_id").order("module_key").range(a, b));
  for (const r of data) {
    const byLoc = m.get(r.user_id) ?? {};
    byLoc[r.location_id] = [...(byLoc[r.location_id] ?? []), r.module_key];
    m.set(r.user_id, byLoc);
  }
  return m;
}

/** The waiting areas each front desk runs (D-0139): counter id → hall ids. */
export const counterHalls = cache(async (): Promise<Map<string, string[]>> => {
  const db = await supabaseServer();
  const data = await allRows<{ counter_id: string; hall_id: string }>((a, b) => db.from("counter_halls").select("counter_id, hall_id").order("counter_id").order("hall_id").range(a, b));
  const m = new Map<string, string[]>();
  for (const r of data) m.set(r.counter_id, [...(m.get(r.counter_id) ?? []), r.hall_id]);
  return m;
});
