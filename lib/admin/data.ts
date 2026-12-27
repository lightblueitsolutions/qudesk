import { GENERIC_LABELS } from "@/lib/labels/format";
import "server-only";

import { cache } from "react";
import { allRows, allRowsOf, unread } from "@/lib/supabase/all-rows";
import { supabaseServer } from "@/lib/supabase/server";

/** Reads for the phase 1 admin screens. Row-level security scopes every one. */

export interface RoleRow { id: string; name: string; tier: number; template_key: string | null; description: string; updated_at: string; location_scope: "assigned" | "all"; permissions_saved_at: string;
  two_factor: "off" | "optional" | "mandatory"; two_factor_methods: ("email" | "app")[]; two_factor_remember_days: number; two_factor_self_off: boolean; two_factor_backup_codes: boolean; ai_assistant: boolean }
export interface UserRow {
  id: string; username: string; full_name: string; first_name: string | null; last_name: string | null; preferred_name: string | null; email: string; phone: string | null; employee_id: string | null;
  role_id: string; status: string; landing_page: string | null; last_sign_in_at: string | null;
  two_factor_on: boolean; two_factor_locked: boolean;
  /** The User ID (D-0290); empty for people from before until theirs is given. */
  user_number: string | null;
}
export interface LocationRow {
  id: string; location_code: string; name: string; country: string | null; country_code: string | null; time_zone: string | null;
  time_format: string | null; date_format: string | null; day_start_hour: number; token_start: number;
  address_line1: string | null; address_line2: string | null; city: string | null; region: string | null; postal_code: string | null; address_country: string;
  logo_path: string | null;
  phone: string | null; local_name: string | null; short_name: string | null;
  email: string | null; head_user_id: string | null; address_line3: string | null;
  currency: string | null;
}

export const listRoles = cache(async (): Promise<RoleRow[]> => {
  const db = await supabaseServer();
  return allRows<RoleRow>((a, b) => db.from("roles").select("id, name, tier, template_key, description, updated_at, location_scope, permissions_saved_at, two_factor, two_factor_methods, two_factor_remember_days, two_factor_self_off, two_factor_backup_codes, ai_assistant").is("deleted_at", null).order("tier").order("name").order("id").range(a, b));
});

/** When each catalogue key was added, for the role editor's "New" badges (D-0151). */
export const catalogueAddedAt = cache(async (): Promise<Map<string, string>> => {
  const db = await supabaseServer();
  const { data } = await db.from("permission_catalogue").select("key, added_at").limit(2000);
  return new Map(((data ?? []) as { key: string; added_at: string }[]).map((r) => [r.key, r.added_at]));
});

export async function rolePermissions(): Promise<Map<string, string[]>> {
  const db = await supabaseServer();
  const data = await allRows<{ role_id: string; permission_key: string }>((a, b) => db.from("role_permissions").select("role_id, permission_key").order("role_id").order("permission_key").range(a, b));
  const m = new Map<string, string[]>();
  for (const r of data) m.set(r.role_id, [...(m.get(r.role_id) ?? []), r.permission_key]);
  return m;
}

/** How many of a role's active people have set up two-factor, and who has not (D-0287). */
export async function roleTwoFactorSetup(roleId: string): Promise<{ total: number; set_up: number; missing: string[] } | null> {
  const { data } = await (await supabaseServer()).rpc("role_two_factor_setup", { p_role_id: roleId });
  return (data ?? null) as { total: number; set_up: number; missing: string[] } | null;
}

export interface UserFilter { roleId?: string; status?: string; locationId?: string; ids?: string[] }

const byName = <P extends { id: string; full_name: string }>(rows: P[]) => rows.sort((a, b) => a.full_name.localeCompare(b.full_name) || a.id.localeCompare(b.id));

export async function listUsers(page: number, q: string, filter: UserFilter = {}): Promise<{ rows: UserRow[]; more: boolean; locations: Map<string, string[]> }> {
  const db = await supabaseServer();
  const people = () => {
    let query = db.from("users").select("id, username, full_name, first_name, last_name, preferred_name, email, phone, employee_id, role_id, status, landing_page, last_sign_in_at, two_factor_on, two_factor_locked, user_number");
    if (filter.roleId) query = query.eq("role_id", filter.roleId);
    if (filter.status) query = query.eq("status", filter.status);
    if (q) query = query.or(`full_name.ilike.%${q.replace(/[%,()]/g, "")}%,preferred_name.ilike.%${q.replace(/[%,()]/g, "")}%,username.ilike.%${q.replace(/[%,()]/g, "")}%`);
    return query.order("full_name").order("id");
  };
  const [first, last] = [(page - 1) * 50, page * 50];
  let rows: UserRow[];
  if (filter.locationId) {
    // Works at the location: assigned to it, or holds a role that covers every location.
    const at = filter.locationId;
    const [assigned, everywhere] = await Promise.all([
      allRows<{ user_id: string }>((a, b) => db.from("user_locations").select("user_id").eq("location_id", at).order("user_id").range(a, b)),
      allRows<{ id: string }>((a, b) => db.from("roles").select("id").or("tier.eq.1,location_scope.eq.all").is("deleted_at", null).order("id").range(a, b)),
    ]);
    const roles = everywhere.map((r) => r.id);
    const wide = roles.length ? await allRows<{ id: string }>((a, b) => db.from("users").select("id").in("role_id", roles).order("id").range(a, b)) : [];
    const ids = [...new Set([...assigned.map((r) => r.user_id), ...wide.map((r) => r.id)])];
    rows = byName(await allRowsOf<UserRow>(filter.ids ? ids.filter((id) => filter.ids!.includes(id)) : ids, (part, a, b) => people().in("id", part).range(a, b))).slice(first, last + 1);
  } else if (filter.ids) {
    rows = byName(await allRowsOf<UserRow>(filter.ids, (part, a, b) => people().in("id", part).range(a, b))).slice(first, last + 1);
  } else {
    const { data, error, status } = await people().range(first, last);
    if (error) throw unread(error, status);
    rows = (data ?? []) as UserRow[];
  }
  const ids = rows.slice(0, 50).map((r) => r.id);
  const ul = ids.length ? await allRows<{ user_id: string; location_id: string }>((a, b) => db.from("user_locations").select("user_id, location_id").in("user_id", ids).order("user_id").order("location_id").range(a, b)) : [];
  const locations = new Map<string, string[]>();
  for (const r of ul) locations.set(r.user_id, [...(locations.get(r.user_id) ?? []), r.location_id]);
  return { rows: rows.slice(0, 50), more: rows.length > 50, locations };
}

/** How many users the organisation has in each status, for the status tabs on Settings, {User_plural}. */
export async function userStatusCounts(): Promise<Record<string, number>> {
  const db = await supabaseServer();
  const data = await allRows<{ status: string }>((a, b) => db.from("users").select("status").order("id").range(a, b));
  const out: Record<string, number> = {};
  for (const r of data) out[r.status] = (out[r.status] ?? 0) + 1;
  return out;
}

export const listLocations = cache(async (): Promise<LocationRow[]> => {
  const db = await supabaseServer();
  return allRows<LocationRow>((a, b) => db.from("locations").select("id, location_code, name, country, country_code, time_zone, time_format, date_format, day_start_hour, token_start, address_line1, address_line2, city, region, postal_code, address_country, logo_path, phone, local_name, short_name, email, head_user_id, address_line3, currency")
    .is("deleted_at", null).order("location_code").order("id").range(a, b));
});

export const getOrganisation = cache(async () => {
  const db = await supabaseServer();
  const [{ data }, head] = await Promise.all([db.from("entities").select("id, org_number, slug, name, location_word, location_word_plural, default_country, default_country_code, default_time_zone, default_time_format, default_date_format, theme_colour, logo_path, default_region, support_name, support_email, support_phone, address_line1, address_line2, address_line3, city, region, postal_code, address_country, default_currency, financial_year_start").single(),
    // The word of the whole organisation: one location may have its own.
    db.from("labels").select("singular, plural").eq("key", "location_head").is("location_id", null).not("entity_id", "is", null).maybeSingle()]);
  return data && { ...data, location_head: head.data?.singular ?? GENERIC_LABELS.location_head.singular, location_head_plural: head.data?.plural ?? GENERIC_LABELS.location_head.plural } as {
    id: string; org_number: string; slug: string; name: string; location_word: string; location_word_plural: string;
    default_country: string; default_country_code: string;
    default_time_zone: string; default_time_format: string; default_date_format: string; theme_colour: string | null; logo_path: string | null; default_currency: string; financial_year_start: number | null;
    default_region: string | null; support_name: string | null; support_email: string | null; support_phone: string | null;
    address_line1: string | null; address_line2: string | null; address_line3: string | null; city: string | null; region: string | null;
    postal_code: string | null; address_country: string | null; location_head: string; location_head_plural: string;
  } | null;
});

export async function labelOverrides(): Promise<{ key: string; location_id: string | null; singular: string; plural: string }[]> {
  const db = await supabaseServer();
  return allRows<{ key: string; location_id: string | null; singular: string; plural: string }>((a, b) => db.from("labels").select("key, location_id, singular, plural").not("entity_id", "is", null).order("key").order("location_id").range(a, b));
}

export async function storedSettings(): Promise<{ level: string; scope_id: string | null; key: string; value: unknown }[]> {
  const db = await supabaseServer();
  return allRows<{ level: string; scope_id: string | null; key: string; value: unknown }>((a, b) => db.from("settings").select("level, scope_id, key, value").in("level", ["organisation", "location"]).order("key").order("level").order("scope_id").range(a, b));
}

export async function listNotifications(page: number) {
  const db = await supabaseServer();
  const { data, error, status } = await db.from("notifications").select("id, kind, body, link, read_at, created_at").order("created_at", { ascending: false }).order("id").range((page - 1) * 50, page * 50);
  if (error) throw unread(error, status);
  return (data ?? []) as { id: string; kind: string; body: { text?: string }; link: string | null; read_at: string | null; created_at: string }[];
}

/** Active users per role, for the role list and editor (names only; RLS limits to users.view holders). */
export async function usersByRole(): Promise<Map<string, string[]>> {
  const db = await supabaseServer();
  const data = await allRows<{ full_name: string; role_id: string }>((a, b) => db.from("users").select("full_name, role_id").neq("status", "deactivated").order("full_name").order("id").range(a, b));
  const m = new Map<string, string[]>();
  for (const u of data) m.set(u.role_id, [...(m.get(u.role_id) ?? []), u.full_name]);
  return m;
}

/** The counters and halls a landing page may point at, at the caller's locations, with who is assigned to each counter. */
export async function landingRecords(): Promise<{
  counters: { id: string; name: string; type: string; location_id: string; assignees: string[] }[];
  halls: { id: string; name: string | null; location_id: string }[];
}> {
  const db = await supabaseServer();
  const [c, uc, h] = await Promise.all([
    allRows<{ id: string; name: string; type: string; location_id: string }>((a, b) => db.from("counters").select("id, name, type, location_id, number").is("deleted_at", null).order("number").order("id").range(a, b)),
    allRows<{ counter_id: string; user_id: string }>((a, b) => db.from("user_counters").select("counter_id, user_id").order("counter_id").order("user_id").range(a, b)),
    allRows<{ id: string; name: string | null; location_id: string }>((a, b) => db.from("halls").select("id, name, location_id").is("deleted_at", null).order("id").range(a, b)),
  ]);
  const assignees = new Map<string, string[]>();
  for (const r of uc) assignees.set(r.counter_id, [...(assignees.get(r.counter_id) ?? []), r.user_id]);
  return {
    counters: c.map((x) => ({ ...x, assignees: assignees.get(x.id) ?? [] })),
    halls: h,
  };
}

/** True when the signed-in user sees every location (super admin, or a role that applies everywhere). */
export const seesAllLocations = cache(async (userId: string): Promise<boolean> => {
  const db = await supabaseServer();
  const { data } = await db.from("users").select("roles(tier, location_scope)").eq("id", userId).single();
  const r = (data as { roles: { tier: number; location_scope: string } | null } | null)?.roles;
  return !!r && (r.tier === 1 || r.location_scope === "all");
});

/** Active and invited users, by name, for pickers such as a {location}'s head (v4.1 §3.3). */
export const listUserNames = cache(async (): Promise<{ id: string; full_name: string }[]> => {
  const db = await supabaseServer();
  return allRows<{ id: string; full_name: string }>((a, b) => db.from("users").select("id, full_name").in("status", ["active", "invited"]).order("full_name").order("id").range(a, b));
});

/**
 * The people that records of this organisation point to (a {provider}'s sign-in, a {location}'s head),
 * also those the lists no longer show: they left, or work elsewhere (D-0292).
 */
export const linkedPeople = cache(async (): Promise<{ id: string; name: string }[]> => {
  const db = await supabaseServer();
  const { data } = await db.rpc("linked_people");
  return (data ?? []) as { id: string; name: string }[];
});

/** Which of these people hold a right the viewer lacks, so they can only be looked at (D-0284). */
export const peopleAbove = async (ids: string[]): Promise<Set<string>> => {
  if (!ids.length) return new Set();
  const { data } = await (await supabaseServer()).rpc("people_above", { p_ids: ids });
  return new Set((data ?? []) as string[]);
};
