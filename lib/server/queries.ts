import "server-only";

import { cache } from "react";
import { supabaseServer } from "@/lib/supabase/server";

/** Reads for the phase 1 admin screens. Row-level security scopes every one. */

export interface RoleRow { id: string; name: string; tier: number; template_key: string | null; description: string; updated_at: string }
export interface UserRow {
  id: string; username: string; full_name: string; email: string; phone: string | null; employee_id: string | null;
  role_id: string; status: string; landing_page: string | null; last_sign_in_at: string | null;
}
export interface LocationRow {
  id: string; location_code: string; name: string; country: string | null; country_code: string | null; time_zone: string | null;
  time_format: string | null; date_format: string | null; day_start_hour: number; token_start: number;
  address_line1: string | null; address_line2: string | null; city: string | null; region: string | null; postal_code: string | null; address_country: string;
  logo_path: string | null;
}

export const listRoles = cache(async (): Promise<RoleRow[]> => {
  const db = await supabaseServer();
  const { data } = await db.from("roles").select("id, name, tier, template_key, description, updated_at").is("deleted_at", null).order("tier").order("name").limit(200);
  return (data ?? []) as RoleRow[];
});

export async function rolePermissions(): Promise<Map<string, string[]>> {
  const db = await supabaseServer();
  const { data } = await db.from("role_permissions").select("role_id, permission_key").limit(20000);
  const m = new Map<string, string[]>();
  for (const r of (data ?? []) as { role_id: string; permission_key: string }[]) m.set(r.role_id, [...(m.get(r.role_id) ?? []), r.permission_key]);
  return m;
}

export async function listUsers(page: number, q: string): Promise<{ rows: UserRow[]; more: boolean; locations: Map<string, string[]> }> {
  const db = await supabaseServer();
  let query = db.from("users").select("id, username, full_name, email, phone, employee_id, role_id, status, landing_page, last_sign_in_at")
    .order("full_name").range((page - 1) * 50, page * 50);
  if (q) query = query.or(`full_name.ilike.%${q.replace(/[%,()]/g, "")}%,username.ilike.%${q.replace(/[%,()]/g, "")}%`);
  const { data } = await query;
  const rows = (data ?? []) as UserRow[];
  const ids = rows.slice(0, 50).map((r) => r.id);
  const { data: ul } = ids.length ? await db.from("user_locations").select("user_id, location_id").in("user_id", ids) : { data: [] };
  const locations = new Map<string, string[]>();
  for (const r of (ul ?? []) as { user_id: string; location_id: string }[]) locations.set(r.user_id, [...(locations.get(r.user_id) ?? []), r.location_id]);
  return { rows: rows.slice(0, 50), more: rows.length > 50, locations };
}

export const listLocations = cache(async (): Promise<LocationRow[]> => {
  const db = await supabaseServer();
  const { data } = await db.from("locations").select("id, location_code, name, country, country_code, time_zone, time_format, date_format, day_start_hour, token_start, address_line1, address_line2, city, region, postal_code, address_country, logo_path")
    .is("deleted_at", null).order("location_code").limit(500);
  return (data ?? []) as LocationRow[];
});

export const getOrganisation = cache(async () => {
  const db = await supabaseServer();
  const { data } = await db.from("entities").select("id, org_number, slug, name, location_word, location_word_plural, location_id_format, location_id_width, default_country, default_country_code, default_time_zone, default_time_format, default_date_format, theme_colour").single();
  return data as {
    id: string; org_number: string; slug: string; name: string; location_word: string; location_word_plural: string;
    location_id_format: string; location_id_width: number; default_country: string; default_country_code: string;
    default_time_zone: string; default_time_format: string; default_date_format: string; theme_colour: string | null;
  } | null;
});

export async function labelOverrides(): Promise<{ key: string; location_id: string | null; singular: string; plural: string }[]> {
  const db = await supabaseServer();
  const { data } = await db.from("labels").select("key, location_id, singular, plural").not("entity_id", "is", null).limit(5000);
  return (data ?? []) as { key: string; location_id: string | null; singular: string; plural: string }[];
}

export async function storedSettings(): Promise<{ level: string; scope_id: string | null; key: string; value: unknown }[]> {
  const db = await supabaseServer();
  const { data } = await db.from("settings").select("level, scope_id, key, value").in("level", ["organisation", "location"]).limit(5000);
  return (data ?? []) as { level: string; scope_id: string | null; key: string; value: unknown }[];
}

export async function listNotifications(page: number) {
  const db = await supabaseServer();
  const { data } = await db.from("notifications").select("id, kind, body, link, read_at, created_at").order("created_at", { ascending: false }).range((page - 1) * 50, page * 50);
  return (data ?? []) as { id: string; kind: string; body: { text?: string }; link: string | null; read_at: string | null; created_at: string }[];
}
