/** The lines of the {pickup_slip} (05 #61, D-0385): each prints unless it is switched off. The {token} itself always prints. */
export const SLIP_SWITCHES = ["pipeline", "name", "received", "ready"] as const;
export type SlipFields = Record<(typeof SLIP_SWITCHES)[number], boolean>;

export function slipFieldsOf(v: unknown): SlipFields {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  return Object.fromEntries(SLIP_SWITCHES.map((k) => [k, o[k] !== false])) as SlipFields;
}
