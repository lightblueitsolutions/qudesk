import "server-only";

import type { ActionState } from "@/lib/admin/actions";
import { loadShell } from "@/lib/context/shell";
import { formatText, GENERIC_LABELS } from "@/lib/labels/format";
import { messageFor } from "@/lib/server/errors";

/** A failed action result, with the message in the tenant's own words. */
export async function failWith(code: string, field?: string): Promise<ActionState> {
  // Without a database there is nobody to ask for the words, and asking would double the wait (D-0288).
  const shell = code === "unreachable" ? null : await loadShell();
  const labels = shell?.kind === "tenant" ? shell.ctx.labels : GENERIC_LABELS;
  return { ok: false, error: formatText(messageFor(code), labels), code, field, at: Date.now() };
}
