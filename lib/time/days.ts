import { zonedParts } from "./clock";

/** A date from an address or a form, when it is one: 2026-02-30 is not. */
export function realDate(v: string | undefined): string | undefined {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v) ? v : undefined;
}

/** The moment a calendar day begins on the clock of a place. */
function midnight(date: string, timeZone: string, plusDays = 0): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + plusDays);
  const want = day.getTime();
  let at = want;
  // Twice: the first guess can lie on the other side of a change of the clocks.
  const ahead = () => {
    const p = zonedParts(new Date(at), timeZone);
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour24}:${p.minute}:${p.second}Z`) - want;
  };
  for (let i = 0; i < 2; i++) at -= ahead();
  // Where the clocks jump over midnight itself there is no midnight: the day begins where they land.
  if (ahead() < 0) at -= ahead();
  return new Date(at).toISOString();
}

/** From the start of the first day up to, not including, the start of the day after the last. */
export function dayBounds(from: string | undefined, to: string | undefined, timeZone: string): { from?: string; until?: string } {
  const [a, z] = [realDate(from), realDate(to)];
  return { from: a && midnight(a, timeZone), until: z && midnight(z, timeZone, 1) };
}
