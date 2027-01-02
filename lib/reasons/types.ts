/** The actions that ask for a reason (v8.1 §8.13, D-0462). The database holds the same list. */
export const REASON_TYPES = [
  { key: "cancel_booking", title: "Cancel a {booking}" },
  { key: "cancel_shift", title: "Remove a {shift}" },
  { key: "over_limit", title: "Go past a soft limit" },
] as const;
export type ReasonType = (typeof REASON_TYPES)[number]["key"];

export interface Reason { id: string; name: string; needs_note: boolean }
/** What was picked: the reason, and its note. Without a list to pick from (no connection) only words are given; the server puts them under Other. */
export interface Picked { id: string | null; note: string }
export const NOTHING: Picked = { id: null, note: "" };

/** How the database takes what was picked for an action that goes past a limit. */
export const overrideOf = (p?: Picked | null) => ({ override_reason_id: p?.id ?? null, override_reason: p?.note.trim() || null });

export const NOTE_LENGTH = 200;
export function pickedOk(p: Picked, list: readonly Reason[] | null): boolean {
  const note = p.note.trim().length;
  if (!list?.length) return note >= 3;
  const r = list.find((x) => x.id === p.id);
  return !!r && (!r.needs_note || note >= 3);
}
