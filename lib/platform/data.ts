import "server-only";

import { supabaseServer } from "@/lib/supabase/server";

/** Reads for the platform console (tier 0). Each database function or policy checks is_product_admin. */

export interface OrgSummary {
  id: string; org_number: string; slug: string; name: string; status: string; location_word: string; created_at: string;
  plan_name: string | null; locations: number; users: number; active_users: number;
}
export interface PlanRow {
  id: string; name: string; price_per_location_month: number; currency: string;
  included_users: number; included_counters: number; included_displays: number; active: boolean;
}
export interface SupportSessionRow { id: string; entity_id: string; admin_user_id: string; reason: string; expires_at: string; created_at: string }

export async function platformOrganisations(): Promise<OrgSummary[]> {
  const db = await supabaseServer();
  const { data } = await db.rpc("platform_organisations");
  return ((data ?? []) as OrgSummary[]).map((o) => ({ ...o, locations: Number(o.locations), users: Number(o.users), active_users: Number(o.active_users) }));
}

export async function listPlans(): Promise<PlanRow[]> {
  const db = await supabaseServer();
  const { data } = await db.from("plans").select("id, name, price_per_location_month, currency, included_users, included_counters, included_displays, active").order("name").limit(100);
  return ((data ?? []) as PlanRow[]).map((p) => ({ ...p, price_per_location_month: Number(p.price_per_location_month) }));
}

export async function supportSessions(): Promise<SupportSessionRow[]> {
  const db = await supabaseServer();
  const { data } = await db.from("platform_support_sessions").select("id, entity_id, admin_user_id, reason, expires_at, created_at").order("created_at", { ascending: false }).limit(200);
  return (data ?? []) as SupportSessionRow[];
}
