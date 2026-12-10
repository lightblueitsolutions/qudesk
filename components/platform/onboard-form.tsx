"use client";

import { useActionState, useState } from "react";
import { onboardAction, type OnboardState } from "@/app/actions/platform";
import { Field, TextInput } from "@/components/ui/field";
import { FormStatus } from "@/components/ui/form-status";
import { Panel } from "@/components/ui/panel";
import { USERNAME_HELP, USERNAME_PATTERN } from "@/lib/validation/username";
import { GENERIC_PACK, type LabelKey } from "@/lib/labels/generic-pack";
import { TIME_ZONES } from "@/lib/time/zones";
import { createT, GENERIC_LABELS } from "@/lib/labels/format";

/** The platform console speaks in generic words; tenants rename theirs in Settings. */
const t = createT(GENERIC_LABELS);

const LABEL_ROWS = (Object.keys(GENERIC_PACK) as LabelKey[]).filter((k) => k !== "location" && k !== "organisation");

/**
 * Onboarding (ux-spec §10.20): one form creates the organisation, its first branch, the
 * Super admin (tier 1) with a forced password change, and any word overrides.
 */
export function OnboardForm({ plans }: { plans: { id: string; name: string }[] }) {
  const [cid, setCid] = useState(() => crypto.randomUUID());
  const [state, action, pending] = useActionState(async (s: OnboardState, f: FormData) => {
    const r = await onboardAction(s, f);
    setCid(crypto.randomUUID());
    return r;
  }, {} as OnboardState);
  if (state.ok && state.orgNumber) {
    return (
      <Panel title="Created">
        <div className="flex flex-col gap-3 text-body">
          <p>ID <span className="figures font-semibold">{state.orgNumber}</span>. Super admin username <span className="figures font-semibold">{state.adminUsername}</span>.</p>
          <p className="text-ink-2">An invitation email goes to the admin. They set their own password at first sign-in.</p>
          <div><a href="/platform/onboarding" className="qd-btn qd-btn--secondary">Create another</a></div>
        </div>
      </Panel>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="cid" value={cid} />
      <Panel title="Identity">
        <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2">
          <Field label="Name"><TextInput name="name" required maxLength={120} /></Field>
          <Field label="Slug" help="Lower case letters, digits and hyphens. Used in the public link."><TextInput name="slug" required pattern="[a-z0-9-]{3,40}" className="figures" /></Field>
          <Field label="Plan">
            <select name="plan_id" className="qd-select" required>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          </Field>
          <Field label="Country"><TextInput name="country" defaultValue="IN" pattern="[A-Z]{2}" maxLength={2} /></Field>
          <Field label="Phone country code"><TextInput name="country_code" defaultValue="+91" pattern="\+[1-9][0-9]{0,3}" className="figures" /></Field>
          <Field label="Time zone">
            <select name="time_zone" defaultValue="Asia/Kolkata" className="qd-select">{TIME_ZONES.map((z) => <option key={z} value={z}>{z}</option>)}</select>
          </Field>
        </div>
      </Panel>
      <Panel title="Branch word and first branch" meta="The word appears in every screen, role name, export and message.">
        <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2">
          <Field label="Word for a branch"><TextInput name="location_word" placeholder={GENERIC_PACK.location.singular} maxLength={30} /></Field>
          <Field label="Plural"><TextInput name="location_word_plural" placeholder={GENERIC_PACK.location.plural} maxLength={30} /></Field>
          <Field label="ID format">
            <select name="location_id_format" defaultValue="numeric" className="qd-select">
              <option value="numeric">Numbers (zero-padded)</option>
              <option value="letters">Letters</option>
              <option value="alphanumeric">Letters and numbers</option>
            </select>
          </Field>
          <Field label="Digits (numbers format)"><TextInput name="location_id_width" type="number" min={2} max={6} defaultValue={2} /></Field>
          <Field label="First branch name"><TextInput name="location_name" required maxLength={120} /></Field>
          <Field label="First branch ID (optional)" help="Left blank, the next number is used."><TextInput name="location_code" maxLength={12} className="figures" /></Field>
        </div>
      </Panel>
      <Panel title="Super admin" meta="Tier 1. Must change the password at first sign-in.">
        <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2">
          <Field label="Username"><TextInput name="admin_username" required pattern={USERNAME_PATTERN} title={USERNAME_HELP} autoCapitalize="none" autoComplete="off" /></Field>
          <Field label="Full name"><TextInput name="admin_full_name" required maxLength={120} /></Field>
          <Field label="Email"><TextInput name="admin_email" type="email" required /></Field>
          <Field label="Employee ID (optional)"><TextInput name="admin_employee_id" maxLength={40} /></Field>
          <Field label="Mobile (optional)">
            <div className="flex gap-2">
              <TextInput name="admin_phone_cc" defaultValue="+91" className="figures w-20" pattern="\+[1-9][0-9]{0,3}" aria-label="Country code" />
              <TextInput name="admin_phone" inputMode="tel" className="figures flex-1" pattern="[0-9 ]{6,15}" />
            </div>
          </Field>
        </div>
      </Panel>
      <Panel title="Words (optional)" meta={t("Leave blank to keep the generic word. The {organisation} can change these later in Settings.")} bodyClassName="">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-table">
            <thead><tr className="border-b border-line text-left text-caption text-ink-3"><th className="h-9 px-3">Key</th><th className="px-3">Singular</th><th className="px-3">Plural</th></tr></thead>
            <tbody>
              {LABEL_ROWS.map((k) => (
                <tr key={k} className="border-b border-line">
                  <td className="h-11 px-3 figures text-ink-2">{k}</td>
                  <td className="px-3"><TextInput name={`label_${k}_s`} placeholder={GENERIC_PACK[k].singular} maxLength={40} /></td>
                  <td className="px-3"><TextInput name={`label_${k}_p`} placeholder={GENERIC_PACK[k].plural} maxLength={40} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <div className="flex items-center gap-3">
        <button type="submit" className="qd-btn qd-btn--primary" disabled={pending}>Create</button>
        <FormStatus state={state} />
      </div>
    </form>
  );
}
