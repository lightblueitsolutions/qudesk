import { z } from "zod";

/** "Applies to all or selected" (v8.1 §8.10, D-0460), one way for every list: what the form part AppliesTo sends, as the database takes it. */
export function appliesFrom(f: FormData): { all_locations: boolean; location_ids: string[] } | null {
  const ids = z.array(z.uuid()).max(500).safeParse(f.getAll("location_ids").map(String));
  if (!ids.success) return null;
  const all = f.get("applies") !== "some";
  return { all_locations: all, location_ids: all ? [] : ids.data };
}

/** What a list writes in its "Applies to" column: the names, the first two and a number, or all. */
export function appliesText(ids: readonly string[] | null, names: ReadonlyMap<string, string>, all: string, others: string): string {
  if (!ids) return all;
  const known = ids.flatMap((id) => names.get(id) ?? []);
  const hidden = ids.length - known.length;
  const shown = known.slice(0, 2);
  const rest = known.length - shown.length + hidden;
  if (!ids.length) return "None"; // every one it was for is inactive
  if (!shown.length) return `${rest} ${others}`;
  return rest ? `${shown.join(", ")} +${rest}` : shown.join(", ");
}
