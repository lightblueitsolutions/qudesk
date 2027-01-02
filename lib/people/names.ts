/**
 * How a member of staff is named (v8.1 §7.2, §7.4; D-0464). On every page and "done by" line: the display name.
 * In the User Master, the audit trail and on documents: the full name. The database has the same rule (private.display_name).
 */
export interface Names { full_name: string; first_name?: string | null; last_name?: string | null; preferred_name?: string | null; employee_id?: string | null }

const isInitial = (w: string) => w.endsWith(".") || [...w].length === 1;
/** Of someone saved before first and last names were kept: the first word that is not an initial. */
const calledBy = (full: string) => full.trim().split(/\s+/).find((w) => !w.endsWith(".") && [...w].length > 2) ?? full.trim();

export const displayName = (u: Names): string =>
  (u.preferred_name || u.first_name || calledBy(u.full_name)) + (u.employee_id ? ` · ${u.employee_id}` : "");

/**
 * What the name boxes start with. Of someone from before, initials at the start stay with the first name. What colleagues
 * saw until now is offered as the preferred name when it is not the first name, so that a save without a change changes no name.
 */
export function namesOf(u: Names): { first: string; last: string; preferred: string } {
  if (u.first_name) return { first: u.first_name, last: u.last_name ?? "", preferred: u.preferred_name ?? "" };
  const words = u.full_name.trim().split(/\s+/);
  const initials = words.findIndex((w) => !isInitial(w));
  const n = initials < 0 ? words.length : initials + 1;
  const first = words.slice(0, n).join(" "), shown = calledBy(u.full_name);
  return { first, last: words.slice(n).join(" "), preferred: u.preferred_name ?? (shown === first ? "" : shown) };
}
