/** Sends what was checked in without internet and fetches what the device keeps (06 §5; browser only). */
import { offlineCheckInAction, reserveTokensAction } from "./actions";
import { outcomeOf, replayPayload, type KeptBooking } from "./queue";
import { changeCheckIn, deviceKey, isSignedOut, listCheckIns, saveDesk, takeFirstVersion, type DeskProfile } from "./store";

export type DeskFrame = Omit<DeskProfile, "saved_at" | "days">;
export interface SyncResult {
  /** False: no connection. "old_page": the site answers, but no longer to this page; a refresh helps. */
  online: boolean | "old_page";
  /** Check-ins sent now, and how many of them belonged to a day that is over. */
  sent: number; late: number;
}

/** Whether the site answers, whatever the network icon says. */
export async function siteAnswers(): Promise<boolean> {
  if (!navigator.onLine) return false;
  try {
    return (await fetch(`/api/version?t=${Date.now()}`, { cache: "no-store", signal: AbortSignal.timeout(8_000) })).ok;
  } catch { return false; }
}

/**
 * One window at a time: every waiting check-in is sent once, oldest first. One that cannot be
 * sent now is passed over, and one that is refused stays with its name. Nothing is removed
 * before the branch has it. Null when another window is at it.
 */
export async function syncDesk(frame: DeskFrame, onChange: () => void): Promise<SyncResult | null> {
  return navigator.locks.request("qudesk-offline", { ifAvailable: true }, async (lock) => {
    if (!lock) return null;
    const out: SyncResult = { online: true, sent: 0, late: 0 };
    try {
      // Somebody signed in again: the names on this device may be read, so what waits can go.
      const key = await deviceKey();
      await takeFirstVersion(frame.entity_id);
      if (await isSignedOut()) await reserve(frame, key);
      // Read again after each one: a check-in made while others are being sent goes in the same round.
      const tried = new Set<string>();
      for (;;) {
        const c = (await listCheckIns()).find((x) => !tried.has(x.cid) && x.state === "waiting" && x.who && (!x.entity_id || x.entity_id === frame.entity_id));
        if (!c?.who) break;
        tried.add(c.cid);
        const o = outcomeOf(await offlineCheckInAction(c.cid, c.location_id, replayPayload(c, c.who, key, c.location_id === frame.location_id ? frame.counter_id : null)));
        if (o.kind === "done") {
          out.sent++;
          if (o.day_over) out.late++;
          const look = o.day_over ? [] : o.review.filter((x) => x === "shift_cancelled" || x === "shift_over" || x === "booking_closed");
          await changeCheckIn(c.cid, look.length ? { state: "sent", note: null, review: look } : null, true);
        } else if (o.kind === "refused") await changeCheckIn(c.cid, { state: "refused", note: o.note });
        else await changeCheckIn(c.cid, { note: o.note });
        onChange();
      }
      await reserve(frame, key);
    } catch {
      out.online = (await siteAnswers()) ? "old_page" : false;
    }
    onChange();
    return out;
  });
}

async function reserve(frame: DeskFrame, key: string): Promise<void> {
  const r = await reserveTokensAction(frame.location_id, key);
  if (!r.ok) return;
  const bookings: Record<string, KeptBooking[]> = {};
  const days = r.data.days.map(({ bookings: b, ...d }) => { bookings[d.business_date] = b; return d; });
  await saveDesk({ ...frame, organisation: r.data.organisation, location: r.data.location, saved_at: new Date().toISOString(), days }, bookings);
}
