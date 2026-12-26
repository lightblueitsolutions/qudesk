/** Sends what was checked in without internet and fetches what the device keeps (06 §5; browser only). */
import { outcomeOf, replayPayload, type DeskAnswer, type KeptBooking, type SendResult } from "./queue";
import { changeCheckIn, closeDesk, deviceKey, hasLeft, isLeaving, isSignedOut, listCheckIns, saveDesk, signOuts, takeFirstVersion, type DeskProfile } from "./store";

export type DeskFrame = Omit<DeskProfile, "saved_at" | "clock_ms" | "days" | "idle_hours" | "signed_out_at">;
/** "down": QuDesk does not answer, whatever the network icon says. "signed_out": it does, but not to this computer. */
export type Line = "up" | "down" | "signed_out";
export interface SyncResult { line: Line; /** Check-ins sent now, and how many of them belonged to a day that is over. */ sent: number; late: number }

/** One question to /api/desk. A line that is dead without saying so is given up after a while. */
async function ask<T>(body: Record<string, unknown> | null, ms: number): Promise<T | Exclude<Line, "up">> {
  if (!navigator.onLine) return "down";
  try {
    const r = await fetch("/api/desk", {
      ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
      cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(ms),
    });
    if (r.type === "opaqueredirect" || r.status === 401) return "signed_out";
    return r.ok ? ((await r.json()) as T) : "down";
  } catch { return "down"; }
}

export async function lineState(): Promise<Line> {
  const r = await ask<{ ok: true }>(null, 8_000);
  return typeof r === "string" ? r : "up";
}

/** Whether the full desk opens: the page itself, not only QuDesk. In trouble, or on a very slow line, it may not. */
export async function deskOpens(counterId: string): Promise<boolean> {
  try {
    const r = await fetch(`/w/${counterId}`, { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(12_000) });
    return r.type === "opaqueredirect" || r.status < 500;
  } catch { return false; }
}

/** Ends the sign-in at QuDesk. False when it cannot be reached. */
export const endSession = async () => (await ask({ do: "sign_out" }, 10_000)) !== "down";

/** A sign-out that was asked for without internet comes first, before anything is read or sent. True: this page is on its way out. */
export async function finishLeaving(): Promise<boolean> {
  if (!(await isLeaving().catch(() => false))) return false;
  if (await endSession()) {
    await hasLeft();
    window.location.replace("/sign-in");
  }
  return true;
}

const NOT_SENT = "It could not be sent.";

/**
 * One window at a time: every waiting check-in is sent once, oldest first. One that cannot be
 * sent now is passed over, and one that is refused stays with its name. Nothing is removed
 * before the branch has it. Null when another window is at it, or somebody is signing out.
 */
export async function syncDesk(frame: DeskFrame, onChange: () => void): Promise<SyncResult | null> {
  if (await finishLeaving()) return null;
  return navigator.locks.request("qudesk-offline", { ifAvailable: true }, async (lock) => {
    if (!lock) return null;
    const out: SyncResult = { line: "up", sent: 0, late: 0 };
    const end = async (line: Line) => {
      out.line = line;
      // The sign-in ran out: no name stays readable, as after a sign-out.
      if (line === "signed_out") await closeDesk();
      onChange();
      return out;
    };
    const key = await deviceKey();
    await takeFirstVersion(frame.entity_id);
    // Signed in again: the names on this device may be read, so what waits can go.
    if (await isSignedOut()) {
      const line = await keep(frame, key);
      if (line !== "up") return end(line);
      onChange();
    }
    // Read again after each one: a check-in made while others are being sent goes in the same round.
    const tried = new Set<string>();
    for (;;) {
      const c = (await listCheckIns()).find((x) => !tried.has(x.cid) && x.state === "waiting" && (x.entity_id === frame.entity_id || x.location_id === frame.location_id));
      if (!c) break;
      tried.add(c.cid);
      if (!c.who) {
        if (await isSignedOut()) break;
        await changeCheckIn(c.cid, { state: "refused", note: "Its name can no longer be read on this computer." });
        continue;
      }
      const r = await ask<SendResult>({ do: "send", cid: c.cid, location_id: c.location_id, check_in: replayPayload(c, c.who, key, c.location_id === frame.location_id ? frame.counter_id : null) }, 15_000);
      if (r === "signed_out") return end(r);
      if (r === "down") {
        await changeCheckIn(c.cid, { note: NOT_SENT });
        onChange();
        // This one alone, or the line? If QuDesk answers, the others go on.
        const line = await lineState();
        if (line !== "up") return end(line);
        continue;
      }
      const o = outcomeOf(r);
      if (o.kind === "done") {
        out.sent++;
        if (o.day_over) out.late++;
        const look = o.day_over ? [] : o.review.filter((x) => x === "shift_cancelled" || x === "shift_over" || x === "booking_closed");
        await changeCheckIn(c.cid, look.length ? { state: "sent", note: null, review: look } : null, true);
      } else await changeCheckIn(c.cid, o.kind === "refused" ? { state: "refused", note: o.note } : { note: o.note });
      onChange();
    }
    return end(await keep(frame, key));
  });
}

async function keep(frame: DeskFrame, key: string): Promise<Line> {
  const asOf = await signOuts();
  const r = await ask<DeskAnswer>({ do: "keep", location_id: frame.location_id, device_key: key }, 12_000);
  if (typeof r === "string") return r;
  if (!r.ok) return "up";
  const { now, user_id, idle_hours, signed_out_at, organisation, location, days } = r.data;
  const ahead = new Date(now).getTime() - Date.now();
  const bookings: Record<string, KeptBooking[]> = {};
  const kept = days.map(({ bookings: b, ...d }) => { bookings[d.business_date] = b; return d; });
  // Below a minute it is the time the answer took, not the clock.
  await saveDesk({ ...frame, organisation, location, user_id, idle_hours, signed_out_at, saved_at: now, clock_ms: Math.abs(ahead) < 60_000 ? 0 : ahead, days: kept }, bookings, asOf);
  return "up";
}
