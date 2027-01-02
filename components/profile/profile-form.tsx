"use client";

import { useActionState, useRef } from "react";
import type { ReactNode } from "react";
import { saveProfileAction, type ActionState } from "@/lib/admin/actions";
import { NameFields } from "@/components/people/name-fields";
import { SaveBar, useDirty } from "@/components/settings/save-bar";
import { Field, TextInput } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { PhoneInput } from "@/components/ui/phone-input";
import { keepTyped, orLineLost } from "@/lib/ui/submit";
import type { Names } from "@/lib/people/names";

/**
 * My profile in two columns, with its save bar at the foot of the page. The other cards come in ready made: they have
 * forms of their own, so only the first card is this form.
 */
export function ProfileForm({ me, countryCode, roleName, locationNames, locationWord, photo, ids, left, right }: {
  me: Names & { employee_id: string | null; username: string; email: string; phone: string | null };
  countryCode: string; roleName: string; locationNames: string; locationWord: string;
  photo: ReactNode; ids: ReactNode; left: ReactNode; right: ReactNode;
}) {
  const [state, action, pending] = useActionState(orLineLost(saveProfileAction), {} as ActionState);
  const ref = useRef<HTMLFormElement>(null);
  const { dirty, discard } = useDirty(ref, state);
  return (
    <div className="qd-form">
      <div className="grid items-start gap-4 narrow:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="My profile" meta="Shown at the bottom of the menu">
            {photo}
            <form id="profile-form" ref={ref} onSubmit={keepTyped(action)} className="grid grid-cols-1 gap-4 phone-lg:grid-cols-2">
              <NameFields of={me} error={state} />
              <Field label="Employee ID" help="Shown after your name."><TextInput name="employee_id" defaultValue={me.employee_id ?? ""} maxLength={30} className="figures" /></Field>
              <Field label="Username"><TextInput defaultValue={me.username} disabled /></Field>
              <Field label="Sign-in email"><TextInput defaultValue={me.email} disabled /></Field>
              <Field label="Phone (optional)"><PhoneInput defaultValue={me.phone} defaultCode={countryCode} /></Field>
              <Field label="Role"><TextInput defaultValue={roleName} disabled /></Field>
              <Field label={locationWord}><TextInput defaultValue={locationNames} disabled /></Field>
            </form>
            {ids}
          </Panel>
          {left}
        </div>
        <div className="flex min-w-0 flex-col gap-4">{right}</div>
      </div>
      <SaveBar form="profile-form" saveLabel="Save" saved="Saved." dirty={dirty} pending={pending} state={state} onDiscard={discard} />
    </div>
  );
}
