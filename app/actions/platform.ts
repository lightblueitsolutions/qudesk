"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { kickJob } from "@/lib/jobs/auth";
import { GENERIC_PACK, isLabelKey } from "@/lib/labels/generic-pack";
import { messageFor } from "@/lib/server/errors";
import { rpc } from "@/lib/server/rpc";
import type { ActionState } from "./admin";

/** Platform console actions (tier 0). Each database function checks is_product_admin again. */

const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? String(f.get(k)).trim() : "");
const cidOf = (f: FormData) => (z.uuid().safeParse(f.get("cid")).success ? String(f.get("cid")) : randomUUID());
const failed = (code: string): ActionState => ({ ok: false, error: messageFor(code), at: Date.now() });

export interface OnboardState extends ActionState { orgNumber?: string; adminUsername?: string }

export async function onboardAction(_: OnboardState, f: FormData): Promise<OnboardState> {
  const labels = Object.keys(GENERIC_PACK)
    .filter((k) => isLabelKey(k) && (str(f, `label_${k}_s`) || str(f, `label_${k}_p`)))
    .map((k) => ({ key: k, singular: str(f, `label_${k}_s`) || GENERIC_PACK[k as keyof typeof GENERIC_PACK].singular, plural: str(f, `label_${k}_p`) || GENERIC_PACK[k as keyof typeof GENERIC_PACK].plural }));
  const phone = str(f, "admin_phone") ? `${str(f, "admin_phone_cc")}${str(f, "admin_phone").replace(/\D/g, "")}` : null;
  const p = {
    name: str(f, "name"),
    slug: str(f, "slug").toLowerCase(),
    plan_id: str(f, "plan_id"),
    location_word: str(f, "location_word") || GENERIC_PACK.location.singular,
    location_word_plural: str(f, "location_word_plural") || undefined,
    location_id_format: str(f, "location_id_format") || "numeric",
    location_id_width: Number(str(f, "location_id_width") || 2),
    country: str(f, "country") || "IN",
    country_code: str(f, "country_code") || "+91",
    time_zone: str(f, "time_zone") || "Asia/Kolkata",
    location: { name: str(f, "location_name"), location_code: str(f, "location_code").toUpperCase() || undefined },
    admin: { username: str(f, "admin_username").toLowerCase(), full_name: str(f, "admin_full_name"), email: str(f, "admin_email").toLowerCase(), phone, employee_id: str(f, "admin_employee_id") || null },
    labels,
  };
  if (!p.name || !p.location.name || !p.admin.full_name) return failed("invalid_name");
  const r = await rpc<{ org_number: string }>("platform_create_organisation", { p_client_event_id: cidOf(f), p });
  if (!r.ok) return failed(r.code);
  kickJob("/api/jobs/provision");
  revalidatePath("/platform/organisations");
  return { ok: true, at: Date.now(), orgNumber: r.data.org_number, adminUsername: p.admin.username };
}

export async function setOrgStatusAction(_: ActionState, f: FormData): Promise<ActionState> {
  const r = await rpc("platform_set_organisation_status", { p_client_event_id: cidOf(f), p_entity: str(f, "entity_id"), p_status: str(f, "status"), p_reason: str(f, "reason") });
  if (!r.ok) return failed(r.code);
  revalidatePath("/platform/organisations");
  return { ok: true, at: Date.now() };
}

export async function savePlanAction(_: ActionState, f: FormData): Promise<ActionState> {
  const n = (k: string) => Number(str(f, k));
  if (!str(f, "name") || [n("price_per_location_month"), n("included_users"), n("included_counters"), n("included_displays")].some((v) => !Number.isFinite(v) || v < 0)) return failed("invalid_setting");
  const r = await rpc("platform_upsert_plan", { p_client_event_id: cidOf(f), p: {
    id: str(f, "id") || undefined, name: str(f, "name"), price_per_location_month: n("price_per_location_month"), currency: str(f, "currency") || "INR",
    included_users: n("included_users"), included_counters: n("included_counters"), included_displays: n("included_displays"), active: str(f, "active") !== "false",
  } });
  if (!r.ok) return failed(r.code);
  revalidatePath("/platform/plans");
  return { ok: true, at: Date.now() };
}

export interface SupportState extends ActionState { view?: unknown }

export async function supportViewAction(_: SupportState, f: FormData): Promise<SupportState> {
  const r = await rpc("platform_support_view", { p_client_event_id: cidOf(f), p_entity: str(f, "entity_id"), p_reason: str(f, "reason") });
  if (!r.ok) return failed(r.code);
  revalidatePath("/platform/support");
  return { ok: true, at: Date.now(), view: r.data };
}
