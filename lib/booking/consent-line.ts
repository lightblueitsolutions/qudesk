/**
 * The consent line read out at the desk (07 §5), one text for the booking, walk-in and
 * offline desks. It promises only what QuDesk does today: removal through Settings, Data
 * requests. Replies to messages are not read, so it does not offer one (D-0255).
 */
export const CONSENT_LINE =
  "Your name and mobile are kept by {org} for {booking_plural} and {visit} updates, shared across its {location_plural}. To have them removed, ask at the {counter_type.front_desk}.";
