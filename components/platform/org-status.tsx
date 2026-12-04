"use client";

import { useActionState, useState } from "react";
import { setOrgStatusAction } from "@/app/actions/platform";
import type { ActionState } from "@/app/actions/admin";
import { FormStatus } from "@/components/ui/form-status";
import { SideSheet } from "@/components/ui/side-sheet";
import { Field, TextInput } from "@/components/ui/field";
import { createT, GENERIC_LABELS } from "@/lib/labels/format";

/** The platform console speaks in generic words; tenants rename theirs in Settings. */
const t = createT(GENERIC_LABELS);

/** Suspend or reactivate one organisation, with a reason that goes into both audit chains. */
export function OrgStatusButton({ entityId, name, status }: { entityId: string; name: string; status: string }) {
  const [open, setOpen] = useState(false);
  const [cid, setCid] = useState(() => crypto.randomUUID());
  const [state, action, pending] = useActionState(async (s: ActionState, f: FormData) => {
    const r = await setOrgStatusAction(s, f);
    if (r.ok) setOpen(false);
    setCid(crypto.randomUUID());
    return r;
  }, {} as ActionState);
  const next = status === "suspended" ? "active" : "suspended";
  const verb = next === "suspended" ? "Suspend" : "Reactivate";
  return (
    <>
      <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => setOpen(true)}>{verb}</button>
      <SideSheet open={open} onClose={() => setOpen(false)} title={`${verb} ${name}`}>
        <form action={action} className="flex flex-col gap-4">
          <input type="hidden" name="cid" value={cid} />
          <input type="hidden" name="entity_id" value={entityId} />
          <input type="hidden" name="status" value={next} />
          <p className="text-body text-ink-2">
            {next === "suspended"
              ? t("Everyone signed in to it is signed out at their next request, and its {counter_type.display_plural} stop. Nothing is deleted.")
              : t("Its staff can sign in again and its {counter_type.display_plural} resume.")}
          </p>
          <Field label="Reason" help="At least 5 characters. Recorded in the audit log."><TextInput name="reason" required minLength={5} maxLength={300} /></Field>
          <div className="flex items-center gap-3">
            <button type="submit" className={`qd-btn ${next === "suspended" ? "qd-btn--danger" : "qd-btn--primary"}`} disabled={pending}>{verb}</button>
            <FormStatus state={state} />
          </div>
        </form>
      </SideSheet>
    </>
  );
}
