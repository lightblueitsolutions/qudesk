/**
 * Change on the screen first, then ask the server (v8.1 §25.5, D-0461). Only for small things that almost
 * always work; what is on NEVER_EARLY is refused here, so that nobody uses it for them by mistake.
 */
export const NEVER_EARLY = ["payment", "report_figure", "personal_record", "permission", "delete_for_good"] as const;
export const MAY_BE_EARLY = ["done_mark", "toggle", "note", "reorder", "small_edit"] as const;
export type OptimisticKind = (typeof MAY_BE_EARLY)[number] | (typeof NEVER_EARLY)[number];
export type Answer<S> = { ok: true; value?: S } | { ok: false; error?: string };

export async function runOptimistic<S>({ kind, before, after, set, send, failed }: {
  kind: OptimisticKind; before: S; after: S; set: (s: S) => void; send: () => Promise<Answer<S>>; failed: (error: string) => void;
}): Promise<boolean> {
  if ((NEVER_EARLY as readonly string[]).includes(kind)) throw new Error(`A ${kind} has to wait for the server.`);
  set(after);
  let r: Answer<S>;
  try { r = await send(); } catch { r = { ok: false }; }
  if (r.ok) { if (r.value !== undefined) set(r.value); return true; }
  set(before);
  failed(r.error ?? "That did not work. Try again.");
  return false;
}
