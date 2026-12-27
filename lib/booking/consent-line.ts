/**
 * The consent line read out at the desk (07 §5), one text for the booking, walk-in and
 * offline desks. It promises only what QuDesk does today: removal through Settings, Data requests.
 */
export const CONSENT_LINE =
  "Your name and mobile are kept by {org} for {booking_plural} and {visit} updates, shared across its {location_plural}. To have them removed, ask at the {counter_type.front_desk}.";

/**
 * Added only while the server says `stop_works`: replies have arrived on every connected channel (D-0443).
 * The only place where the interface offers it; the test keeps it so.
 */
export const STOP_LINE = "To end the messages, reply STOP to one of them.";
export const withStop = (line: string, stopWorks: boolean) => (stopWorks ? `${line} ${STOP_LINE}` : line);
