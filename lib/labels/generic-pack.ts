/**
 * The `generic` word pack: the only pack QuDesk ships (spec 02 §5.3, decision 10 §2 #2).
 *
 * Every tenant-facing noun in the interface is a label key from this list.
 * Interface code never writes these words literally; it calls the label helper
 * (`lib/labels/format.ts`). The CI words check (`scripts/ci/check-words.ts`) reads
 * this file to know which words to look for.
 *
 * Seed data for the `labels` table is generated from this file, so the code and the
 * database can never disagree about the generic values.
 */

export interface LabelForms {
  singular: string;
  plural: string;
}

export const GENERIC_PACK = {
  organisation: { singular: "Organisation", plural: "Organisations" },
  location: { singular: "Location", plural: "Locations" },
  hall: { singular: "Waiting area", plural: "Waiting areas" },
  counter: { singular: "Counter", plural: "Counters" },
  "counter_type.front_desk": { singular: "Front desk", plural: "Front desks" },
  "counter_type.service": { singular: "Service counter", plural: "Service counters" },
  "counter_type.touchpoint": { singular: "Touchpoint", plural: "Touchpoints" },
  "counter_type.pipeline": { singular: "Pipeline", plural: "Pipelines" },
  "counter_type.display": { singular: "Display", plural: "Displays" },
  provider: { singular: "Provider", plural: "Providers" },
  person: { singular: "Visitor", plural: "Visitors" },
  contact: { singular: "Contact", plural: "Contacts" },
  household: { singular: "Household", plural: "Households" },
  booking: { singular: "Booking", plural: "Bookings" },
  booking_ref: { singular: "Booking reference", plural: "Booking references" },
  token: { singular: "Token", plural: "Tokens" },
  visit: { singular: "Visit", plural: "Visits" },
  shift: { singular: "Shift", plural: "Shifts" },
  bracket: { singular: "Arrival time", plural: "Arrival times" },
  service: { singular: "Service", plural: "Services" },
  service_time: { singular: "Service time", plural: "Service times" },
  queue: { singular: "Queue", plural: "Queues" },
  queue_operator: { singular: "Queue operator", plural: "Queue operators" },
  walk_in: { singular: "Walk-in", plural: "Walk-ins" },
  direct_token: { singular: "Direct token", plural: "Direct tokens" },
  returning: { singular: "Returning", plural: "Returning" },
  transferred: { singular: "Transferred", plural: "Transferred" },
  missed: { singular: "Missed", plural: "Missed" },
  order: { singular: "Order", plural: "Orders" },
  ready: { singular: "Ready for pickup", plural: "Ready for pickup" },
  pickup_slip: { singular: "Pickup slip", plural: "Pickup slips" },
  checkout: { singular: "Check out", plural: "Check out" },
  tag: { singular: "Tag", plural: "Tags" },
  user: { singular: "User", plural: "Users" },
  location_head: { singular: "Location head", plural: "Location heads" },
  capture: { singular: "Onward visits", plural: "Onward visits" },
} as const satisfies Record<string, LabelForms>;

export type LabelKey = keyof typeof GENERIC_PACK;

export const LABEL_KEYS = Object.keys(GENERIC_PACK) as LabelKey[];

export function isLabelKey(value: string): value is LabelKey {
  return Object.prototype.hasOwnProperty.call(GENERIC_PACK, value);
}

/** Label keys whose values a visitor sees (TV, prints, booking link): these get visitor-language strings. */
export const VISITOR_FACING_KEYS: readonly LabelKey[] = [
  "token",
  "booking_ref",
  "provider",
  "hall",
  "ready",
  "pickup_slip",
  "counter",
  "location",
  "booking",
  "person",
] as const;
