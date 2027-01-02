"use client";

import { useActionState } from "react";
import { saveProfileAction, type ActionState } from "@/lib/admin/actions";
import { NameFields } from "@/components/people/name-fields";
import { Field, TextInput } from "@/components/ui/field";
import { FormStatus } from "@/components/ui/form-status";
import { PhoneInput } from "@/components/ui/phone-input";
import { keepTyped, orLineLost } from "@/lib/ui/submit";
import type { Names } from "@/lib/people/names";

export function ProfileForm({ me, countryCode, roleName, locationNames, locationWord }: {
  me: Names & { employee_id: string | null; username: string; email: string; phone: string | null };
  countryCode: string; roleName: string; locationNames: string; locationWord: string;
}) {
  const [state, action, pending] = useActionState(orLineLost(saveProfileAction), {} as ActionState);
  return (
    <form onSubmit={keepTyped(action)} className="grid grid-cols-1 gap-4 tablet:grid-cols-2">
      <NameFields of={me} error={state} />
      <Field label="Employee ID" help="Shown after your name."><TextInput name="employee_id" defaultValue={me.employee_id ?? ""} maxLength={30} className="figures" /></Field>
      <Field label="Username"><TextInput defaultValue={me.username} disabled /></Field>
      <Field label="Sign-in email"><TextInput defaultValue={me.email} disabled /></Field>
      <Field label="Phone (optional)"><PhoneInput defaultValue={me.phone} defaultCode={countryCode} /></Field>
      <Field label="Role"><TextInput defaultValue={roleName} disabled /></Field>
      <Field label={locationWord}><TextInput defaultValue={locationNames} disabled /></Field>
      <div className="flex items-center gap-3 tablet:col-span-2">
        <button type="submit" className="qd-btn qd-btn--primary" disabled={pending}>Save</button>
        <FormStatus state={state} />
      </div>
    </form>
  );
}
