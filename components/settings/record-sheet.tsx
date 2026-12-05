"use client";

import { useActionState, useState, type ReactNode } from "react";
import type { ActionState } from "@/app/actions/admin";
import { FormStatus } from "@/components/ui/form-status";
import { SideSheet } from "@/components/ui/side-sheet";

type Action = (prev: ActionState, f: FormData) => Promise<ActionState>;

/**
 * Add / Edit side sheet for one setup record (ux-spec §10.15): the record's fields come in
 * as children (plain inputs), Save calls the record's server action. An optional remove
 * action shows a secondary button at the bottom, never the primary one.
 */
export function RecordSheet({
  title, triggerLabel, triggerClass = "qd-btn qd-btn--ghost qd-btn--sm", id, locationId, save, remove, removeLabel = "Remove",
  removeReason = false, canEdit = true, children,
}: {
  title: string; triggerLabel: ReactNode; triggerClass?: string; id?: string | null; locationId?: string | null;
  save: Action; remove?: Action; removeLabel?: string; removeReason?: boolean; canEdit?: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [cids, setCids] = useState({ save: "", del: "" });
  const formId = `rec-${id ?? "new"}-${title.length}`;
  const [state, action, pending] = useActionState(async (prev: ActionState, f: FormData) => {
    const r = await save(prev, f);
    if (r.ok) setOpen(false);
    return r;
  }, {} as ActionState);
  const [delState, delAction, delPending] = useActionState(async (prev: ActionState, f: FormData) => {
    const r = await remove!(prev, f);
    if (r.ok) setOpen(false);
    return r;
  }, {} as ActionState);

  return (
    <>
      <button type="button" className={triggerClass} onClick={() => { setCids({ save: crypto.randomUUID(), del: crypto.randomUUID() }); setOpen(true); }}>
        {triggerLabel}
      </button>
      <SideSheet
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        footer={
          <>
            <FormStatus state={state} />
            <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setOpen(false)}>Cancel</button>
            {canEdit ? <button type="submit" form={formId} className="qd-btn qd-btn--primary" disabled={pending}>Save</button> : null}
          </>
        }
      >
        {open ? (
          <form id={formId} action={action} className="flex flex-col gap-4">
            <input type="hidden" name="cid" value={cids.save} />
            {id ? <input type="hidden" name="id" value={id} /> : null}
            {locationId ? <input type="hidden" name="location_id" value={locationId} /> : null}
            <fieldset disabled={!canEdit} className="contents">{children}</fieldset>
          </form>
        ) : null}
        {open && id && remove && canEdit ? (
          <form action={delAction} className="mt-8 flex flex-col gap-2 border-t border-line pt-4">
            <input type="hidden" name="cid" value={cids.del} />
            <input type="hidden" name="id" value={id} />
            {removeReason ? <input name="reason" className="qd-input" placeholder="Reason" required minLength={3} maxLength={200} aria-label="Reason" /> : null}
            <div className="flex items-center gap-3">
              <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={delPending}>{removeLabel}</button>
              <FormStatus state={delState} />
            </div>
          </form>
        ) : null}
      </SideSheet>
    </>
  );
}
