"use client";

import { useActionState, useMemo, useState } from "react";
import { forceResetAction, saveUserAction, setUserStatusAction, type ActionState } from "@/app/actions/admin";
import { Field, TextInput } from "@/components/ui/field";
import { FormStatus } from "@/components/ui/form-status";
import { PhoneInput } from "@/components/ui/phone-input";
import { SideSheet } from "@/components/ui/side-sheet";

export interface StaffSheetUser {
  id: string; username: string; full_name: string; email: string; phone: string | null; employee_id: string | null;
  role_id: string; status: string; landing_page: string | null; location_ids: string[];
}

interface Props {
  user: StaffSheetUser | null;
  roles: { id: string; name: string; tier: number }[];
  locations: { id: string; code: string; name: string }[];
  locationWord: string;
  countryCode: string;
  canEdit: boolean;
  canStatus: boolean;
  canLanding: boolean;
  isSuperAdmin: boolean;
  triggerLabel: string;
  triggerClass: string;
  title: string;
}

const newCid = () => crypto.randomUUID();

/** Add or edit one staff member in the 560 px side sheet. */
export function StaffSheet(p: Props) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(async (prev: ActionState, f: FormData) => {
    const r = await saveUserAction(prev, f);
    if (r.ok && !p.user) setOpen(false);
    return r;
  }, {} as ActionState);
  const [statusState, statusAction] = useActionState(setUserStatusAction, {} as ActionState);
  const [resetState, resetAction] = useActionState(forceResetAction, {} as ActionState);
  const [cids, setCids] = useState<Record<string, string>>({});
  const cid = cids.save ?? "";
  const u = p.user;
  const roleOptions = useMemo(() => p.roles.filter((r) => r.tier === 2 || p.isSuperAdmin), [p.roles, p.isSuperAdmin]);

  return (
    <>
      <button type="button" className={p.triggerClass} onClick={() => { setCids({ save: newCid(), active: newCid(), suspended: newCid(), deactivated: newCid(), reset: newCid() }); setOpen(true); }}>{p.triggerLabel}</button>
      <SideSheet
        open={open}
        onClose={() => setOpen(false)}
        title={p.title}
        footer={
          <>
            <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setOpen(false)}>Cancel</button>
            {p.canEdit ? <button type="submit" form={`staff-${u?.id ?? "new"}`} className="qd-btn qd-btn--primary" disabled={pending}>Save</button> : null}
          </>
        }
      >
        <form id={`staff-${u?.id ?? "new"}`} action={action} className="flex flex-col gap-4">
          <input type="hidden" name="cid" value={cid} />
          {u ? <input type="hidden" name="id" value={u.id} /> : null}
          <Field label="Full name"><TextInput name="full_name" defaultValue={u?.full_name} required maxLength={120} /></Field>
          <Field label="Username" help={u ? "Usernames cannot be changed." : "3 to 30 lowercase letters, digits, _ or -."}>
            <TextInput name="username" defaultValue={u?.username} required disabled={!!u} pattern="[a-z0-9_\-]{3,30}" autoCapitalize="none" />
          </Field>
          <Field label="Sign-in email" help={u && !p.isSuperAdmin ? "Only the super admin can change the email." : undefined}>
            <TextInput name="email" type="email" defaultValue={u?.email} required disabled={!!u && !p.isSuperAdmin} />
          </Field>
          {u && !p.isSuperAdmin ? <input type="hidden" name="email" value={u.email} /> : null}
          <Field label="Phone (optional)"><PhoneInput defaultValue={u?.phone} defaultCode={p.countryCode} /></Field>
          <Field label="Employee ID (optional)"><TextInput name="employee_id" defaultValue={u?.employee_id ?? ""} maxLength={30} className="figures" /></Field>
          <Field label="Role">
            <select name="role_id" defaultValue={u?.role_id ?? ""} className="qd-select" required>
              <option value="" disabled>Choose a role</option>
              {roleOptions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Field>
          <fieldset className="flex flex-col gap-2">
            <legend className="qd-label mb-1">{p.locationWord}</legend>
            {p.locations.map((l) => (
              <label key={l.id} className="flex items-center gap-2 text-table">
                <input type="checkbox" name="location_ids" value={l.id} defaultChecked={u ? u.location_ids.includes(l.id) : p.locations.length === 1} className="qd-check" />
                <span className="figures text-ink-3">{l.code}</span> {l.name}
              </label>
            ))}
          </fieldset>
          {p.canLanding ? (
            <Field label="Landing page (optional)" help="Where this person lands after signing in, for example /today.">
              <TextInput name="landing_page" defaultValue={u?.landing_page ?? ""} pattern="(/[a-z0-9/_\-]*)?" />
            </Field>
          ) : null}
          <FormStatus state={state} />
        </form>

        {u && p.canStatus ? (
          <div className="mt-6 flex flex-col gap-2 border-t border-line pt-4">
            <h3 className="text-h3 font-semibold">Access</h3>
            <div className="flex flex-wrap gap-2">
              {(["active", "suspended", "deactivated"] as const).filter((s) => s !== u.status).map((s) => (
                <form key={s} action={statusAction}>
                  <input type="hidden" name="cid" value={cids[s] ?? ""} />
                  <input type="hidden" name="id" value={u.id} />
                  <input type="hidden" name="status" value={s} />
                  <button type="submit" className={`qd-btn qd-btn--sm ${s === "deactivated" ? "qd-btn--danger" : "qd-btn--secondary"}`}>
                    {s === "active" ? "Reactivate" : s === "suspended" ? "Suspend" : "Deactivate"}
                  </button>
                </form>
              ))}
              {p.canEdit ? (
                <form action={resetAction}>
                  <input type="hidden" name="cid" value={cids.reset ?? ""} />
                  <input type="hidden" name="id" value={u.id} />
                  <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm">Require a new password</button>
                </form>
              ) : null}
            </div>
            <FormStatus state={statusState.error || statusState.ok ? statusState : resetState} />
          </div>
        ) : null}
      </SideSheet>
    </>
  );
}
