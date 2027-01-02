"use client";

import dynamic from "next/dynamic";
import { useActionState, useEffect, useState, type ReactNode } from "react";
import type { ReasonType } from "@/lib/reasons/types";
import type { ActionState } from "@/lib/admin/actions";
import { deleteMasterAction, masterUsageAction, type MasterKind } from "@/lib/setup/master-actions";
import { keepTyped, numbered, orLineLost, orLineLostAdding } from "@/lib/ui/submit";
import { FormStatus } from "@/components/ui/form-status";
import { LinkReady } from "./link-ready";
import { SideSheet } from "@/components/ui/side-sheet";

const ReasonField = dynamic(() => import("@/components/ui/reason-field"));

type Action = (prev: ActionState, f: FormData) => Promise<ActionState>;

/**
 * Add / Edit side sheet for one setup record (ux-spec §10.15): the record's fields come in
 * as children (plain inputs), Save calls the record's server action. An optional remove
 * action shows a secondary button at the bottom, never the primary one.
 *
 * For a master (`master` set, D-0147) the remove action is "Mark inactive": the sheet shows
 * how many records name it, and offers Delete for good only when none do (v4.1 §12.2).
 */
export function RecordSheet({
  title, triggerLabel, triggerClass = "qd-btn qd-btn--secondary qd-btn--sm", id, locationId, save, remove, removeLabel = "Remove",
  removeReason, canEdit = true, master, saveLabel = "Save", share, children,
}: {
  title: string; triggerLabel: ReactNode; triggerClass?: string; id?: string | null; locationId?: string | null;
  save: Action; remove?: Action; removeLabel?: string; /** The kind of reason the remove action asks for. */ removeReason?: ReasonType; canEdit?: boolean; master?: MasterKind;
  saveLabel?: string; /** The words before an address that Save makes, when shared. */ share?: string; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [cids, setCids] = useState({ save: "", del: "" });
  const [numberOf] = useState(numbered);
  /** The record a save made before something of it was refused: the next press changes that one. */
  const [half, setHalf] = useState<string | null>(null);
  const formId = `rec-${id ?? "new"}-${title.length}`;
  const [answer, action, pending] = useActionState(async (prev: ActionState, f: FormData) => {
    const r = await orLineLostAdding(save)(prev, f);
    if (!r.ok && r.id && !id) setHalf(r.id);
    if (r.ok && !r.link) setOpen(false);
    return r;
  }, {} as ActionState);
  /** What an earlier opening of this form was told is not said again in a new one. */
  const [old, setOld] = useState<ActionState | null>(null);
  const state: ActionState = answer === old ? {} : answer;
  const [delState, delAction, delPending] = useActionState(async (prev: ActionState, f: FormData) => {
    const r = await orLineLost(remove!)(prev, f);
    if (r.ok) setOpen(false);
    return r;
  }, {} as ActionState);
  const [goneState, goneAction, gonePending] = useActionState(async (prev: ActionState, f: FormData) => {
    const r = await orLineLost((s: ActionState, x: FormData) => deleteMasterAction(master!, s, x))(prev, f);
    if (r.ok) setOpen(false);
    return r;
  }, {} as ActionState);
  const [usage, setUsage] = useState<number | null>(null);
  useEffect(() => {
    if (!open || !master || !id || !remove || !canEdit) return;
    let live = true;
    masterUsageAction(master, id).then((u) => { if (live) setUsage(u ? u.records : null); }, () => null);
    return () => { live = false; };
  }, [open, master, id, remove, canEdit]);
  const made = state.link && state.linkFor === cids.save ? state.link : null;
  const label = master ? "Mark inactive" : removeLabel;

  return (
    <>
      <button type="button" className={triggerClass} onClick={() => { setCids({ save: crypto.randomUUID(), del: crypto.randomUUID() }); setHalf(null); setOld(answer); setOpen(true); }}>
        {triggerLabel}
      </button>
      <SideSheet
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        footer={
          made ? <button type="button" className="qd-btn qd-btn--primary" onClick={() => setOpen(false)}>Done</button> : <>
            <FormStatus state={state} />
            <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setOpen(false)}>Cancel</button>
            {canEdit ? <button type="submit" form={formId} className="qd-btn qd-btn--primary" disabled={pending}>{saveLabel}</button> : null}
          </>
        }
      >
        {made ? <LinkReady link={made} qr={state.linkQr} share={share ?? title} /> : open ? (
          <form id={formId} onSubmit={keepTyped((f) => { const n = numberOf(f); setCids((c) => ({ ...c, save: n })); action(f); })} className="flex flex-col gap-4">
            {half ? <p className="qd-banner qd-banner--warn" role="status">It is added already, but not finished. Save again to finish it. Or close this and change it, or mark it inactive, in the list.</p> : null}
            <input type="hidden" name="cid" value={cids.save} />
            {id ?? half ? <input type="hidden" name="id" value={id ?? half ?? ""} /> : null}
            {locationId ? <input type="hidden" name="location_id" value={locationId} /> : null}
            <fieldset disabled={!canEdit} className="contents">{children}</fieldset>
          </form>
        ) : null}
        {open && id && remove && canEdit ? (
          <div className="mt-8 flex flex-col gap-2 border-t border-line pt-4">
            {master ? (
              <p className="text-small text-ink-2" data-testid="master-usage">
                {usage === null ? "Checking where this is used…"
                  : usage > 0 ? `In use on ${usage.toLocaleString("en-IN")} record${usage === 1 ? "" : "s"}. Mark it inactive instead: it leaves every list you pick from and stays on those records.`
                  : "Not used on any record yet. Delete it for good, or mark it inactive to keep it for later."}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              <form action={delAction} className="contents">
                <input type="hidden" name="cid" value={cids.del} />
                <input type="hidden" name="id" value={id} />
                {removeReason && locationId ? <ReasonField type={removeReason} locationId={locationId} label={label} pending={delPending} className="qd-btn qd-btn--secondary qd-btn--sm" />
                  : <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={delPending}>{label}</button>}
              </form>
              {master && usage === 0 ? (
                <form action={goneAction} className="contents">
                  <input type="hidden" name="cid" value={cids.del} />
                  <input type="hidden" name="id" value={id} />
                  <button type="submit" className="qd-btn qd-btn--danger qd-btn--sm" disabled={gonePending}>Delete for good</button>
                </form>
              ) : null}
              <FormStatus state={delState.error ? delState : goneState} />
            </div>
          </div>
        ) : null}
      </SideSheet>
    </>
  );
}
