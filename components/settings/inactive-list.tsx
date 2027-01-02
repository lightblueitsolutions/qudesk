"use client";

import { useActionState, useState } from "react";
import type { ActionState } from "@/lib/admin/actions";
import { deleteMasterAction, reactivateMasterAction, type MasterKind } from "@/lib/setup/master-actions";
import { firstOf } from "@/lib/format/shown";
import { FormStatus } from "@/components/ui/form-status";

export interface InactiveRow { id: string; name: string; inactive_at: string }

function Row({ kind, row, when }: { kind: MasterKind; row: InactiveRow; when: string }) {
  const [cid] = useState(() => crypto.randomUUID());
  const [backState, back, backPending] = useActionState(reactivateMasterAction.bind(null, kind), {} as ActionState);
  const [goneState, gone, gonePending] = useActionState(deleteMasterAction.bind(null, kind), {} as ActionState);
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2">
      <span className="flex flex-col">
        <span className="text-table">{row.name}</span>
        <span className="text-caption text-ink-3">Inactive since {when}</span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <FormStatus state={backState.error ? backState : goneState} savedText="Done." />
        <form action={back}><input type="hidden" name="cid" value={cid} /><input type="hidden" name="id" value={row.id} />
          <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={backPending}>Reactivate</button></form>
        <form action={gone}><input type="hidden" name="cid" value={cid} /><input type="hidden" name="id" value={row.id} />
          <button type="submit" className="qd-btn qd-btn--ghost qd-btn--sm" disabled={gonePending}>Delete for good</button></form>
      </span>
    </li>
  );
}

/** The inactive records of one master, folded away under the active list (D-0147). */
export function InactiveList({ kind, rows: all, dates }: { kind: MasterKind; rows: InactiveRow[]; dates: Record<string, string> }) {
  const { rows, more } = firstOf(all, 200);
  if (!rows.length) return null;
  return (
    <details className="border-t border-line" data-testid="inactive-list">
      <summary className="cursor-pointer px-4 py-3 text-small text-ink-2">Inactive ({rows.length}{more ? "+" : ""})</summary>
      <ul className="divide-y divide-line">
        {rows.map((r) => <Row key={r.id} kind={kind} row={r} when={dates[r.id] ?? ""} />)}
        {more ? <li className="px-4 py-2 text-caption text-ink-3">Showing the last 200. Older ones show here once some of these are back in use or deleted.</li> : null}
      </ul>
    </details>
  );
}
