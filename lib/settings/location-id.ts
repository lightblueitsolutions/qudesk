/** Examples of the {location} IDs a format produces, for the live example on Settings, {Organisation} (D-0130). */
export function idExamples(format: string, width: number): string {
  if (format === "letters") return "You type each one: for example CEN, NOR";
  if (format === "alphanumeric") return "You type each one: for example C01, NORTH2";
  const w = Math.min(6, Math.max(2, Math.trunc(width) || 2));
  return [1, 2, 3].map((n) => String(n).padStart(w, "0")).join(", ") + ", …";
}
