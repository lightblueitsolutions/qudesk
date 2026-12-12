/**
 * The one helper that escapes user text before it goes into an HTML string (LBIT v6.1 §1.3).
 * React escapes what it renders; use this wherever HTML is built as a string instead
 * (the offline token print, any future email or printable template).
 */
const MAP: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(text: string | number | null | undefined): string {
  return String(text ?? "").replace(/[&<>"']/g, (c) => MAP[c]!);
}
