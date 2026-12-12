import "server-only";

import { cache } from "react";
import { supabaseServer } from "@/lib/supabase/server";

/** Reads for the branch setup screens (phase 2). Row-level security scopes every one. */

export interface HallRow { id: string; name: string | null; seats: number; is_default: boolean }
export interface CounterRow { id: string; name: string; number: number; type: string; default_hall_id: string | null; call_by: string }
export interface ProviderRow { id: string; name: string; user_id: string | null; target_minutes: number; display_prefix: string | null }
export interface DisplayRow { id: string; name: string; layout: string; privacy: string; voice_repeat: number; hide_first_stage: boolean; paired_at: string | null; last_heartbeat_at: string | null; voice_languages: string[] | null; announcement: string | null }
export interface PipelineRow { id: string; name: string; capacity: number | null; current_version: number }
export interface StageRow { pipeline_id: string; version: number; position: number; name: string; counter_id: string | null }
export interface BookingLinkRow { id: string; label: string; code: string; provider_id: string | null; active: boolean; expires_at: string }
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
  const { data } = await db.from("halls").select("id, name, seats, is_default").eq("location_id", location).is("deleted_at", null).order("is_default", { ascending: false }).order("created_at").limit(200);
  return (data ?? []) as HallRow[];
});

export const listCounters = cache(async (location: string): Promise<CounterRow[]> => {
  const db = await supabaseServer();
  const { data } = await db.from("counters").select("id, name, number, type, default_hall_id, call_by").eq("location_id", location).is("deleted_at", null).order("number").limit(500);
  return (data ?? []) as CounterRow[];
});

export const counterStaff = cache(async (): Promise<Map<string, string[]>> => {
  const db = await supabaseServer();
  const { data } = await db.from("user_counters").select("counter_id, user_id").limit(20000);
  const m = new Map<string, string[]>();
  for (const r of (data ?? []) as { counter_id: string; user_id: string }[]) m.set(r.counter_id, [...(m.get(r.counter_id) ?? []), r.user_id]);
  return m;
});

export const userHalls = cache(async (): Promise<Map<string, string[]>> => {
  const db = await supabaseServer();
  const { data } = await db.from("user_halls").select("hall_id, user_id").limit(20000);
  const m = new Map<string, string[]>();
  for (const r of (data ?? []) as { hall_id: string; user_id: string }[]) m.set(r.user_id, [...(m.get(r.user_id) ?? []), r.hall_id]);
  return m;
});

/** Active users assigned to a location, for "who may work here" lists. */
export const locationUsers = cache(async (location: string): Promise<{ id: string; full_name: string }[]> => {
  const db = await supabaseServer();
  const { data: links } = await db.from("user_locations").select("user_id").eq("location_id", location).limit(5000);
  const ids = ((links ?? []) as { user_id: string }[]).map((l) => l.user_id);
  if (!ids.length) return [];
  const { data } = await db.from("users").select("id, full_name").in("id", ids).neq("status", "deactivated").order("full_name").limit(5000);
  return (data ?? []) as { id: string; full_name: string }[];
});

export const listProviders = cache(async (): Promise<{ rows: ProviderRow[]; locations: Map<string, string[]> }> => {
  const db = await supabaseServer();
  const [{ data }, { data: links }] = await Promise.all([
    db.from("providers").select("id, name, user_id, target_minutes, display_prefix").is("deleted_at", null).order("name").limit(2000),
    db.from("provider_locations").select("provider_id, location_id").limit(20000),
  ]);
  const locations = new Map<string, string[]>();
  for (const l of (links ?? []) as { provider_id: string; location_id: string }[]) locations.set(l.provider_id, [...(locations.get(l.provider_id) ?? []), l.location_id]);
  return { rows: (data ?? []) as ProviderRow[], locations };
});

export const listDisplays = cache(async (location: string): Promise<{ rows: DisplayRow[]; counters: Map<string, string[]> }> => {
  const db = await supabaseServer();
  const { data } = await db.from("displays").select("id, name, layout, privacy, voice_repeat, hide_first_stage, paired_at, last_heartbeat_at, voice_languages, announcement").eq("location_id", location).is("deleted_at", null).order("name").limit(200);
  const rows = (data ?? []) as DisplayRow[];
  const counters = new Map<string, string[]>();
  if (rows.length) {
    const { data: links } = await db.from("display_counters").select("display_id, counter_id").in("display_id", rows.map((r) => r.id)).limit(5000);
    for (const l of (links ?? []) as { display_id: string; counter_id: string }[]) counters.set(l.display_id, [...(counters.get(l.display_id) ?? []), l.counter_id]);
  }
  return { rows, counters };
});

/** The organisation's own voice recordings (live ones only). */
export const listVoiceClips = cache(async (): Promise<{ id: string; language: string; clip_key: string; storage_path: string }[]> => {
  const db = await supabaseServer();
  const { data } = await db.from("voice_clips").select("id, language, clip_key, storage_path").is("deleted_at", null).order("created_at", { ascending: false }).limit(2000);
  return (data ?? []) as { id: string; language: string; clip_key: string; storage_path: string }[];
});

export const listPipelines = cache(async (location: string): Promise<{ rows: PipelineRow[]; stages: StageRow[]; entry: Map<string, string[]> }> => {
  const db = await supabaseServer();
  const { data } = await db.from("pipelines").select("id, name, capacity, current_version").eq("location_id", location).is("deleted_at", null).order("name").limit(200);
  const rows = (data ?? []) as PipelineRow[];
  if (!rows.length) return { rows, stages: [], entry: new Map() };
  const ids = rows.map((r) => r.id);
  const [{ data: versions }, { data: entries }] = await Promise.all([
    db.from("pipeline_versions").select("id, pipeline_id, version").in("pipeline_id", ids).limit(5000),
    db.from("pipeline_entry_counters").select("pipeline_id, counter_id").in("pipeline_id", ids).limit(5000),
  ]);
  const current = ((versions ?? []) as { id: string; pipeline_id: string; version: number }[]).filter((v) => rows.find((r) => r.id === v.pipeline_id)?.current_version === v.version);
  const { data: stageRows } = current.length
    ? await db.from("pipeline_stages").select("pipeline_version_id, position, name, counter_id").in("pipeline_version_id", current.map((v) => v.id)).order("position").limit(5000)
    : { data: [] };
  const byVersion = new Map(current.map((v) => [v.id, v]));
  const stages = ((stageRows ?? []) as { pipeline_version_id: string; position: number; name: string; counter_id: string | null }[]).map((s) => ({
    pipeline_id: byVersion.get(s.pipeline_version_id)!.pipeline_id, version: byVersion.get(s.pipeline_version_id)!.version, position: s.position, name: s.name, counter_id: s.counter_id,
  }));
  const entry = new Map<string, string[]>();
  for (const e of (entries ?? []) as { pipeline_id: string; counter_id: string }[]) entry.set(e.pipeline_id, [...(entry.get(e.pipeline_id) ?? []), e.counter_id]);
  return { rows, stages, entry };
});

export const listBookingLinks = cache(async (location: string): Promise<BookingLinkRow[]> => {
  const db = await supabaseServer();
  const { data } = await db.from("booking_links").select("id, label, code, provider_id, active, expires_at").eq("location_id", location).is("deleted_at", null).order("created_at").limit(500);
  return (data ?? []) as BookingLinkRow[];
});

export const listTags = cache(async (): Promise<TagRow[]> => {
  const db = await supabaseServer();
  const { data } = await db.from("tags").select("id, name, colour").is("deleted_at", null).order("name").limit(500);
  return (data ?? []) as TagRow[];
});

export async function listShifts(location: string, from: string, to: string): Promise<ShiftRow[]> {
  const db = await supabaseServer();
  const { data } = await db.from("shifts")
    .select("id, provider_id, counter_id, hall_id, business_date, starts_at, ends_at, prebook_cap, prebook_block, walkin_cap, walkin_block, online_cap, online_block, overrun_minutes, pattern_id")
    .eq("location_id", location).eq("status", "active").gte("business_date", from).lte("business_date", to).order("starts_at").limit(5000);
  return (data ?? []) as ShiftRow[];
}

export async function listPatterns(location: string): Promise<PatternRow[]> {
  const db = await supabaseServer();
  const { data } = await db.from("shift_patterns").select("id, provider_id, counter_id, hall_id, weekday, start_time, end_time, caps, overrun_minutes, valid_from, valid_to")
    .eq("location_id", location).is("deleted_at", null).order("weekday").order("start_time").limit(2000);
  return (data ?? []) as PatternRow[];
}

export async function listClosedDates(location: string, from: string): Promise<{ date: string; reason: string }[]> {
  const db = await supabaseServer();
  const { data } = await db.from("closed_dates").select("date, reason").eq("location_id", location).gte("date", from).order("date").limit(500);
  return (data ?? []) as { date: string; reason: string }[];
}

/** Modules switched off per user and {location} (D-0150), for the given users: user → location → modules. */
export async function userExclusions(ids: string[]): Promise<Map<string, Record<string, string[]>>> {
  const m = new Map<string, Record<string, string[]>>();
  if (!ids.length) return m;
  const db = await supabaseServer();
  const { data } = await db.from("user_location_module_exclusions").select("user_id, location_id, module_key").in("user_id", ids).limit(20000);
  for (const r of (data ?? []) as { user_id: string; location_id: string; module_key: string }[]) {
    const byLoc = m.get(r.user_id) ?? {};
    byLoc[r.location_id] = [...(byLoc[r.location_id] ?? []), r.module_key];
    m.set(r.user_id, byLoc);
  }
  return m;
}

/** The waiting areas each front desk runs (D-0139): counter id → hall ids. */
export const counterHalls = cache(async (): Promise<Map<string, string[]>> => {
  const db = await supabaseServer();
  const { data } = await db.from("counter_halls").select("counter_id, hall_id").limit(5000);
  const m = new Map<string, string[]>();
  for (const r of (data ?? []) as { counter_id: string; hall_id: string }[]) m.set(r.counter_id, [...(m.get(r.counter_id) ?? []), r.hall_id]);
  return m;
});
