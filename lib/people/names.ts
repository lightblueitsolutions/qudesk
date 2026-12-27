/**
 * How a member of staff is named (v8.1 §7.2, §7.4; D-0464). On every page and "done by" line: the display name.
 * In the User Master, the audit trail and on documents: the full name. The database has the same rule (private.display_name).
 */
export interface Names { full_name: string; first_name?: string | null; last_name?: string | null; preferred_name?: string | null; employee_id?: string | null }

/** Of someone saved before first and last names were kept: the first word that is not an initial. */
const calledBy = (full: string) => full.trim().split(/\s+/).find((w) => !w.endsWith(".") && [...w].length > 2) ?? full.trim();

export const displayName = (u: Names): string =>
  (u.preferred_name || u.first_name || calledBy(u.full_name)) + (u.employee_id ? ` · ${u.employee_id}` : "");

/** What the two name boxes start with. */
export function namesOf(u: Names): { first: string; last: string } {
  if (u.first_name) return { first: u.first_name, last: u.last_name ?? "" };
  const [first = "", ...rest] = u.full_name.trim().split(/\s+/);
  return { first, last: rest.join(" ") };
}
