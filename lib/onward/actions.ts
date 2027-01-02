"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { loadShell } from "@/lib/context/shell";
import { formatText, GENERIC_LABELS } from "@/lib/labels/format";
import { messageFor } from "@/lib/server/errors";
import { kickOutbox } from "@/lib/jobs/auth";
import { rpc } from "@/lib/server/rpc";

/**
 * Touchpoint, pipeline, checkout and tag actions (03 §9 to §11, §15; 08 phase 6). Each
 * validates with Zod and calls one database function that checks permission and branch,
 * writes the event with before/after rows, and broadcasts.
 */

export type Result<T> = { ok: true; data: T } | { ok: false; error: string; code: string };

async function fail(code: string): Promise<{ ok: false; error: string; code: string }> {
  const shell = await loadShell();
  const labels = shell.kind === "tenant" ? shell.ctx.labels : GENERIC_LABELS;
  return { ok: false, error: formatText(messageFor(code), labels), code };
}
async function call<T>(fn: string, args: Record<string, unknown>, revalidate = true): Promise<Result<T>> {
  const r = await rpc<T>(fn, args);
  if (r.ok && revalidate) revalidatePath("/w", "layout");
  if (r.ok) kickOutbox();
  return r.ok ? { ok: true, data: r.data } : fail(r.code);
}
const uuid = z.uuid();
const ids = (...v: unknown[]) => v.every((x) => uuid.safeParse(x).success);

export interface FoundVisit {
  visit_id: string; token: string; token_number: number; token_series: string; status: string; checked_in_at: string;
  person_name: string | null; phone: string | null; provider_name: string | null;
}
export async function findVisitsAction(locationId: string, q: string): Promise<Result<FoundVisit[]>> {
  if (!ids(locationId)) return fail("not_found");
  const s = q.trim().slice(0, 40);
  if (!s) return { ok: true, data: [] };
  const r = await call<FoundVisit[] | null>("find_visits", { p_location_id: locationId, p_q: s }, false);
  return r.ok ? { ok: true, data: r.data ?? [] } : r;
}

export interface TrailStep { kind: string; at: string; counter_name: string | null; provider_name: string | null; recall: string | null; stage: string | null; by: string | null }
export interface Trail {
  visit_id: string; status: string; outcome: string | null; checked_in_at: string; checked_out_at: string | null; checkout_kind: string | null; tag_ids: string[];
  booking: { created_at: string; source_kind: string; booked_by: string | null } | null; steps: TrailStep[];
}
export async function visitTrailAction(visitId: string): Promise<Result<Trail>> {
  if (!ids(visitId)) return fail("not_found");
  return call("visit_trail", { p_visit_id: visitId }, false);
}

export interface LastVisit { date: string; provider_name: string | null }
/** Up to three earlier visits; empty where the {counter}'s setting is off (05 #43). */
export async function lastVisitsAction(counterId: string, visitId: string): Promise<Result<LastVisit[]>> {
  if (!ids(counterId, visitId)) return fail("not_found");
  return call("last_visits", { p_counter_id: counterId, p_visit_id: visitId }, false);
}

export async function tapAction(cid: string, counterId: string, visitId: string): Promise<Result<{ event_id: string; visit_id: string; credited_provider_name: string | null }>> {
  if (!ids(cid, counterId, visitId)) return fail("not_found");
  return call("tap", { p_client_event_id: cid, p_counter_id: counterId, p_visit_id: visitId });
}

export interface OrderResult { order_id: string; visit_id: string; stage_position: number; status: string; over_capacity: boolean; event_id: string | null; ready?: boolean }
export async function createOrderAction(cid: string, pipelineId: string, visitId: string, counterId: string): Promise<Result<OrderResult>> {
  if (!ids(cid, pipelineId, visitId, counterId)) return fail("not_found");
  return call("create_order", { p_client_event_id: cid, p_pipeline_id: pipelineId, p_visit_id: visitId, p_counter_id: counterId });
}

const otcInput = z.object({
  cid: uuid, pipelineId: uuid, counterId: uuid, personId: uuid.optional(),
  phone: z.string().regex(/^\+[1-9][0-9]{6,14}$/).optional(), name: z.string().trim().max(80).optional(), consentAgreed: z.boolean().default(false),
});
export async function otcTokenAction(input: z.input<typeof otcInput>): Promise<Result<{ visit_id: string; token: string; order_id: string; event_id: string | null }>> {
  const v = otcInput.safeParse(input);
  if (!v.success) return fail("invalid_value");
  const i = v.data;
  return call("issue_otc_token", {
    p_client_event_id: i.cid, p_pipeline_id: i.pipelineId, p_counter_id: i.counterId,
    p: { person_id: i.personId ?? null, phone: i.phone ?? null, name: i.name || null, consent_agreed: i.consentAgreed },
  });
}

export async function advanceOrderAction(cid: string, orderId: string, counterId: string): Promise<Result<OrderResult>> {
  if (!ids(cid, orderId, counterId)) return fail("not_found");
  return call("advance_order", { p_client_event_id: cid, p_order_id: orderId, p_counter_id: counterId });
}

export async function collectOrderAction(cid: string, orderId: string, counterId: string): Promise<Result<OrderResult>> {
  if (!ids(cid, orderId, counterId)) return fail("not_found");
  return call("collect_order", { p_client_event_id: cid, p_order_id: orderId, p_counter_id: counterId });
}

export async function checkoutAction(cid: string, visitId: string, counterId?: string): Promise<Result<{ event_id: string; outcome: string }>> {
  if (!ids(cid, visitId) || (counterId && !ids(counterId))) return fail("not_found");
  return call("checkout", { p_client_event_id: cid, p_visit_id: visitId, p_counter_id: counterId ?? null });
}

export async function setTagAction(cid: string, visitId: string, tagId: string, on: boolean): Promise<Result<{ event_id: string | null }>> {
  if (!ids(cid, visitId, tagId)) return fail("not_found");
  return call("set_tag", { p_client_event_id: cid, p_visit_id: visitId, p_tag_id: tagId, p_on: on });
}
