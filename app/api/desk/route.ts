import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { endThisSession } from "@/lib/auth/sign-out";
import type { DeskAnswer, SendResult } from "@/lib/offline/queue";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";

/**
 * The front desk's door for a time without internet (06 §5, D-0347): keep, send and sign out.
 * A plain address, not a server action: a page that stood open for days, or was kept on the
 * computer, still finds it after an update, and a request can be given up when the line is
 * dead. The session is checked in the proxy, the rights in the database.
 */
export const dynamic = "force-dynamic";

const uuid = z.uuid();
const checkIn = z.object({
  device_key: uuid, token_number: z.number().int().positive(), business_date: z.iso.date(), occurred_at: z.iso.datetime({ offset: true }),
  shift_id: uuid, booking_id: uuid.nullable().default(null), name: z.string().trim().min(1).max(80).nullable(), phone: z.string().regex(/^\+[1-9][0-9]{6,14}$/).nullable(),
  no_mobile: z.boolean(), headcount: z.number().int().min(1).max(50), consent_agreed: z.boolean().default(false), made_by: uuid.nullable().default(null), source_counter_id: uuid.nullable(),
}).refine((v) => v.booking_id !== null || v.name !== null);
const ask = z.discriminatedUnion("do", [
  z.object({ do: z.literal("keep"), location_id: uuid, device_key: uuid }),
  z.object({ do: z.literal("send"), location_id: uuid, cid: uuid, check_in: z.unknown() }),
  z.object({ do: z.literal("sign_out") }),
]);
const answer = (body: DeskAnswer | SendResult | { ok: true }) => NextResponse.json(body, { headers: { "cache-control": "no-store" } });

/** Whether QuDesk answers, and this computer is signed in (the proxy sends everybody else away). */
export const GET = () => answer({ ok: true });

export async function POST(req: NextRequest) {
  // Only our own pages: another site cannot send with this person's sign-in.
  const from = req.headers.get("origin");
  if (!from || !URL.canParse(from) || new URL(from).host !== (req.headers.get("x-forwarded-host") ?? req.headers.get("host"))) return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  const q = ask.safeParse(await req.json().catch(() => null));
  if (!q.success) return answer({ ok: false, code: "invalid_value", message: (await failWith("invalid_value")).error });
  if (q.data.do === "sign_out") {
    await endThisSession();
    return answer({ ok: true });
  }
  if (q.data.do === "keep") return answer(await rpc("reserve_tokens", { p_location_id: q.data.location_id, p_device_key: q.data.device_key, p_bookings: true }) as DeskAnswer);
  const v = checkIn.safeParse(q.data.check_in);
  const r = v.success ? await rpc("offline_check_in", { p_client_event_id: q.data.cid, p_location_id: q.data.location_id, p: v.data }) : { ok: false as const, code: "invalid_value" };
  return answer(r.ok ? r as SendResult : { ...r, message: (await failWith(r.code)).error });
}
