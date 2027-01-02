"use client";

import { deleteMasterAction, reactivateMasterAction, type MasterKind } from "@/lib/setup/master-actions";
import { firstOf } from "@/lib/format/shown";
import { ActionButton } from "@/components/ui/action-button";

export interface InactiveRow { id: string; name: string; inactive_at: string }

function Row({ kind, row, when }: { kind: MasterKind; row: InactiveRow; when: string }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5">
      <span className="flex flex-col">
        <span className="font-semibold">{row.name}</span>
        <span className="text-caption text-ink-3">Inactive since {when}</span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <ActionButton action={reactivateMasterAction.bind(null, kind)} fields={{ id: row.id }} done="Active again.">Reactivate</ActionButton>
        <ActionButton action={deleteMasterAction.bind(null, kind)} fields={{ id: row.id }} busy="Deleting…" done="Deleted." className="qd-btn qd-btn--secondary qd-btn--sm text-bad">Delete for good</ActionButton>
      </span>
    </li>
  );
}

/** The inactive records of one master, folded away under the active list (D-0147). */
export function InactiveList({ kind, rows: all, dates, open = false }: { kind: MasterKind; rows: InactiveRow[]; dates: Record<string, string>; open?: boolean }) {
  const { rows, more } = firstOf(all, 200);
  if (!rows.length) return null;
  return (
    <details open={open} className="border-t border-line" data-testid="inactive-list">
      <summary className="cursor-pointer px-4 py-3 text-small text-ink-2">Inactive ({rows.length}{more ? "+" : ""})</summary>
      <ul className="divide-y divide-line">
        {rows.map((r) => <Row key={r.id} kind={kind} row={r} when={dates[r.id] ?? ""} />)}
        {more ? <li className="px-4 py-2 text-caption text-ink-3">Showing the last 200. Older ones show here once some of these are back in use or deleted.</li> : null}
      </ul>
    </details>
  );
}
