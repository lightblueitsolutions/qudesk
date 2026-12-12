/**
 * Unsaved changes on the page (v6.1 §9.6). Forms that track a dirty state report it here, so
 * the update pill can ask before it reloads. An open dialog or sheet counts as unsaved too:
 * someone is in the middle of something.
 */
const dirty = new Set<string>();

export function setUnsaved(id: string, isDirty: boolean): void {
  if (isDirty) dirty.add(id);
  else dirty.delete(id);
}

export function hasUnsaved(doc: Pick<Document, "querySelector"> | null = typeof document === "undefined" ? null : document): boolean {
  if (dirty.size > 0) return true;
  return !!doc?.querySelector("dialog[open] form");
}
