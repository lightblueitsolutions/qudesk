"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { LINK_CODE } from "@/lib/booking-link/code";
import { currentRobotCheck } from "@/lib/booking-link/robot-check";
import { clientIp, linkRpc, verifyTurnstile } from "@/lib/booking-link/server";
import { toPublicShift, type PublicShift, type RawLinkShift } from "@/lib/booking-link/view";
import { kickOutbox } from "@/lib/jobs/auth";
import type { LabelOverrides } from "@/lib/labels/format";
import { messageFor } from "@/lib/server/errors";

/**
 * Public booking-link actions (03 §4). No session: each goes through a server-secret
 * database function that applies the link's rules and the fixed spam guards. Each refuses
 * first when the robot check has no keys (D-0256), and asks the robot check before anything that
 * costs the company money or a place (D-0381).
 */

type Out<T> = { ok: true; data: T } | { ok: false; error: string; code: string };
/** Named only beside a short code of before; a long code is the whole address (D-0482). */
const slug = z.string().regex(/^[a-z0-9-]{0,40}$/);
const code = z.string().regex(LINK_CODE);
const phone = z.string().regex(/^\+[1-9][0-9]{6,14}$/);

/** The sentence still has its {words} in it: the page fills in the company's own. */
const err = (code: string): { ok: false; error: string; code: string } => ({ ok: false, error: messageFor(code), code });

export async function linkDayAction(s: string, c: string, date: string): Promise<Out<PublicShift[]>> {
  if (!currentRobotCheck()) return err("link_no_robot_check");
  if (!slug.safeParse(s).success || !code.safeParse(c).success || !z.iso.date().safeParse(date).success) return err("invalid_value");
  const r = await linkRpc<{ ok: boolean; reason?: string; shifts?: RawLinkShift[] }>("link_day",
    { p_slug: s, p_code: c, p_date: date, p_ip: await clientIp() });
  if (!r.ok) return err(r.code);
  if (!r.data.ok) return err(r.data.reason === "rate_limited" ? "rate_limited" : "link_closed");
  return { ok: true, data: (r.data.shifts ?? []).map(toPublicShift) };
}

const CODE_REFUSALS: Record<string, string> = {
  rate_limited: "rate_limited", daily_limit: "link_codes_used_up", invalid_phone: "invalid_phone", closed: "link_closed", unavailable: "link_code_unavailable",
};

export async function linkRequestCodeAction(s: string, c: string, mobile: string, robot: string): Promise<Out<null>> {
  if (!currentRobotCheck()) return err("link_no_robot_check");
  if (!slug.safeParse(s).success || !code.safeParse(c).success) return err("invalid_value");
  if (!phone.safeParse(mobile).success) return err("invalid_phone");
  const ip = await clientIp();
  if (!(await verifyTurnstile(robot, ip))) return err("turnstile_failed");
  const r = await linkRpc<{ ok: boolean; reason?: string }>("link_request_code", { p_slug: s, p_code: c, p_phone: mobile, p_ip: ip });
  if (!r.ok) return err(r.code);
  if (!r.data.ok) return err(CODE_REFUSALS[r.data.reason ?? ""] ?? "unexpected");
  kickOutbox(true);
  return { ok: true, data: null };
}

export async function linkVerifyCodeAction(s: string, c: string, mobile: string, otp: string): Promise<Out<{ token: string; persons: { id: string; name: string }[] }>> {
  if (!currentRobotCheck()) return err("link_no_robot_check");
  if (!slug.safeParse(s).success || !code.safeParse(c).success || !phone.safeParse(mobile).success) return err("invalid_value");
  const r = await linkRpc<{ ok: boolean; reason?: string; token?: string; persons?: { id: string; name: string }[] }>("link_verify_code",
    { p_slug: s, p_code: c, p_phone: mobile, p_otp: otp.replace(/\D/g, "").slice(0, 6), p_ip: await clientIp() });
  if (!r.ok) return err(r.code);
  if (!r.data.ok) {
    const reason = r.data.reason ?? "";
    return err(reason === "wrong" ? "otp_wrong" : reason === "too_many" ? "otp_locked" : reason === "expired" ? "otp_expired" : reason === "rate_limited" ? "rate_limited" : "unexpected");
  }
  return { ok: true, data: { token: r.data.token!, persons: r.data.persons ?? [] } };
}

const confirmSchema = z.object({
  phone, name: z.string().trim().max(80).optional(), person_id: z.uuid().optional(), shift_id: z.uuid(),
  consent: z.boolean(), token: z.string().max(128).optional(), turnstile: z.string().max(2048), client_event_id: z.uuid().optional(),
});

export interface Confirmed {
  reference: string; business_date: string; starts_at: string; ends_at: string; provider_name: string; location_name: string; organisation_name: string;
  name: string; template: unknown; labels: { organisation: LabelOverrides | null; location: LabelOverrides | null };
}

export async function linkConfirmAction(s: string, c: string, input: z.input<typeof confirmSchema>): Promise<Out<Confirmed>> {
  if (!currentRobotCheck()) return err("link_no_robot_check");
  if (!slug.safeParse(s).success || !code.safeParse(c).success) return err("invalid_value");
  const p = confirmSchema.safeParse(input);
  if (!p.success) return err(p.error.issues[0]?.path[0] === "phone" ? "invalid_phone" : "invalid_value");
  if (!p.data.person_id && !p.data.name) return err("invalid_name");
  const ip = await clientIp();
  if (!(await verifyTurnstile(p.data.turnstile, ip))) return err("turnstile_failed");
  const { turnstile, ...rest } = p.data;
  void turnstile;
  const r = await linkRpc<Confirmed & { ok: boolean }>("link_confirm",
    { p_slug: s, p_code: c, p: { ...rest, client_event_id: rest.client_event_id ?? randomUUID() }, p_ip: ip });
  // Staff read "issue a token instead"; a visitor at home can only choose another shift.
  if (!r.ok) return r.code === "same_day_too_soon" ? { ...err("link_too_late"), code: r.code } : err(r.code);
  kickOutbox();
  return { ok: true, data: r.data };
}
