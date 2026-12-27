"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState, useState, type ReactNode } from "react";
import type { ActionState } from "@/lib/admin/actions";
import { LINE_LOST } from "@/lib/arrival/attempts";
import { toast } from "@/lib/ui/toast";

/**
 * One button that does one thing on the server (v8.1 §25.4, §25.8; D-0461). It answers the press at once, can't be pressed
 * twice, and its own number (client event id) makes a repeated press harmless. The result shows over the page, so nothing moves.
 */
export function ActionButton({ action, fields = {}, children, busy = "Saving…", done = "Saved.", className = "qd-btn qd-btn--secondary qd-btn--sm", disabled, title, testId }: {
  action: (prev: ActionState, f: FormData) => Promise<ActionState>; fields?: Record<string, string>; children: ReactNode;
  busy?: string; done?: string; className?: string; disabled?: boolean; title?: string; testId?: string;
}) {
  const [cid, setCid] = useState(() => crypto.randomUUID());
  // The message is given here and not after drawing: the row with this button may be gone by then.
  const [, run, pending] = useActionState(async (prev: ActionState, f: FormData): Promise<ActionState> => {
    const r = await action(prev, f).catch((e: unknown): ActionState => { unstable_rethrow(e); return { error: LINE_LOST }; });
    if (r.error) toast(r.error, { tone: "bad" });
    else if (r.ok) toast(r.note ?? done);
    return r;
  }, {} as ActionState);
  return (
    <form action={(f) => { setCid(crypto.randomUUID()); run(f); }} className="contents">
      <input type="hidden" name="cid" value={cid} />
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <button type="submit" className={className} disabled={disabled || pending} aria-busy={pending || undefined} title={title} data-testid={testId}>
        {pending ? <><span className="qd-spin" aria-hidden />{busy}</> : children}
      </button>
    </form>
  );
}
