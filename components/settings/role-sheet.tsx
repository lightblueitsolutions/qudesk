"use client";

import { useActionState, useState } from "react";
import { deleteRoleAction, saveRoleAction, type ActionState } from "@/app/actions/admin";
import { Field, TextInput } from "@/components/ui/field";
import { FormStatus } from "@/components/ui/form-status";
import { SideSheet } from "@/components/ui/side-sheet";

export interface PermissionGroup { module: string; items: { key: string; label: string; held: boolean }[] }

/** Role editor: name, description and permissions grouped by module (granular RBAC, D-0010). */
export function RoleSheet({ role, groups, canEdit, triggerLabel, triggerClass, title }: {
  role: { id: string; name: string; rawName: string; description: string; rawDescription: string; tier: number; permissions: string[] } | null;
  groups: PermissionGroup[];
  canEdit: boolean;
  triggerLabel: string;
  triggerClass: string;
  title: string;
}) {
  const [open, setOpen] = useState(false);
  const [cids, setCids] = useState<{ save: string; del: string }>({ save: "", del: "" });
  const [state, action, pending] = useActionState(async (prev: ActionState, f: FormData) => {
    const r = await saveRoleAction(prev, f);
    if (r.ok && !role) setOpen(false);
    return r;
  }, {} as ActionState);
  const [delState, delAction] = useActionState(async (prev: ActionState, f: FormData) => {
    const r = await deleteRoleAction(prev, f);
    if (r.ok) setOpen(false);
    return r;
  }, {} as ActionState);
  const locked = role?.tier === 1;
  const editable = canEdit && !locked;

  return (
    <>
      <button type="button" className={triggerClass} onClick={() => { setCids({ save: crypto.randomUUID(), del: crypto.randomUUID() }); setOpen(true); }}>{triggerLabel}</button>
      <SideSheet
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        footer={
          <>
            <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setOpen(false)}>Cancel</button>
            {editable ? <button type="submit" form={`role-${role?.id ?? "new"}`} className="qd-btn qd-btn--primary" disabled={pending}>Save</button> : null}
          </>
        }
      >
        {locked ? <p className="mb-4 text-table text-ink-2">The super admin holds every permission and cannot be changed.</p> : null}
        <form id={`role-${role?.id ?? "new"}`} action={action} className="flex flex-col gap-4">
          <input type="hidden" name="cid" value={cids.save} />
          {role ? (
            <>
              <input type="hidden" name="id" value={role.id} />
              {/* Unchanged names keep their placeholders, so they follow the tenant's words (D-0025). */}
              <input type="hidden" name="raw_name" value={role.rawName} />
              <input type="hidden" name="shown_name" value={role.name} />
              <input type="hidden" name="raw_description" value={role.rawDescription} />
              <input type="hidden" name="shown_description" value={role.description} />
            </>
          ) : null}
          <Field label="Role name"><TextInput name="name" defaultValue={role?.name} required minLength={2} maxLength={60} disabled={!editable} /></Field>
          <Field label="Description"><TextInput name="description" defaultValue={role?.description} maxLength={300} disabled={!editable} /></Field>
          {groups.map((g) => (
            <fieldset key={g.module} className="flex flex-col gap-1.5">
              <legend className="qd-label mb-1 capitalize">{g.module.replace(/_/g, " ")}</legend>
              {g.items.map((it) => (
                <label key={it.key} className="flex items-start gap-2 text-table">
                  <input
                    type="checkbox"
                    name="permissions"
                    value={it.key}
                    defaultChecked={locked || role?.permissions.includes(it.key)}
                    disabled={!editable || !it.held}
                    className="qd-check mt-0.5"
                  />
                  <span>{it.label}<span className="block font-mono text-caption text-ink-4">{it.key}</span></span>
                </label>
              ))}
            </fieldset>
          ))}
          <FormStatus state={state} />
        </form>
        {role && editable ? (
          <form action={delAction} className="mt-6 border-t border-line pt-4">
            <input type="hidden" name="cid" value={cids.del} />
            <input type="hidden" name="id" value={role.id} />
            <button type="submit" className="qd-btn qd-btn--danger qd-btn--sm">Delete role</button>
            <FormStatus state={delState} />
          </form>
        ) : null}
      </SideSheet>
    </>
  );
}
