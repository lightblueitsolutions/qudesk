/** Every kind of event in plain words, for the log on Live view. The words in braces are the organisation's own. */
export const EVENT_TEXT: Record<string, string> = {
  "visit.checked_in": "Checked in", "visit.walk_in": "{Walk_in}", "visit.direct": "Sent straight in", "visit.otc": "Arrived",
  "visit.checked_out": "{Checkout}", "visit.headcount_set": "Number of people changed",
  "queue.called": "Called", "queue.recalled": "Called again", "queue.served": "Served", "queue.missed": "{Missed}", "queue.moved_back": "Moved back",
  "queue.transferred": "{Transferred}", "queue.transferred_out": "{Transferred} out", "queue.transferred_in": "{Transferred} in",
  "queue.left": "Walked out", "queue.returning": "{Returning}", "touch.tapped": "Tapped", "call.out_of_order": "Called out of order",
  "order.created": "{Order} opened", "order.stage_advanced": "{Order} moved on", "order.ready": "{Ready}", "order.collected": "Collected", "order.closed": "{Order} closed",
  "booking.created": "{Booking} made", "booking.cancelled": "{Booking} cancelled", "booking.moved": "{Booking} moved", "booking.declined": "{Booking} declined",
  "booking.no_show": "{Booking} not used", "booking.refused": "{Booking} refused by the buffer",
  "prompt.shown": "Prompt raised", "prompt.answered": "Prompt answered", "provider.messaged": "Message to the operators",
  "event.undone": "Undone", "event.corrected": "Corrected", "guard.override": "Guard overridden", "cap.override": "Limit passed with a reason",
  "no_mobile.used": "No-mobile {booking}", "tag.set": "{Tag} set", "tag.removed": "{Tag} removed",
  "person.renamed": "Name changed", "person.merged": "Two records joined", "contact.identity_removed": "Name and mobile removed",
};

/** A kind without words yet still reads as words, never as a key. */
export function eventText(kind: string): string {
  const words = kind.replace(/[._]/g, " ");
  return EVENT_TEXT[kind] ?? words.charAt(0).toUpperCase() + words.slice(1);
}
