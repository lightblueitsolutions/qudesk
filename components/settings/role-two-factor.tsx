"use client";

import { useActionState, useState } from "react";
import type { ActionState } from "@/lib/admin/actions";
import { setRoleTwoFactorAction } from "@/lib/auth/two-factor-actions";
import { FormStatus } from "@/components/ui/form-status";

export interface RoleTwoFactorValue {
  mode: "off" | "optional" | "mandatory"; methods: ("email" | "app")[]; rememberDays: number; selfOff: boolean;
}

const MODES = [
  ["off", "Off", "Not used for this role."],
  ["optional", "Optional", "Each person decides, or you turn it on for them in their profile."],
  ["mandatory", "Mandatory", "Everyone on this role must use it."],
] as const;

/** The Super Admin role's section: always on, the same everywhere, nothing to set (D-0257). */
export function SuperAdminTwoFactor() {
  return (
    <section className="rounded-panel border border-line bg-surface" data-testid="role-two-factor">
      <header className="border-b border-line px-4 py-3">
        <h2 className="text-h3 font-semibold text-ink">Two-factor sign-in</h2>
        <p className="text-small text-ink-3">Always on for this role. Nobody can turn it off.</p>
      </header>
      <p className="p-4 text-table text-ink-2">After the password: an emailed code or the authenticator app, asked once every 30 days on each computer. Each person keeps their own backup codes in My profile.</p>
    </section>
  );
}

/** A role's two-factor section (v6.1 §5.7, D-0197). Saved on its own. */
export function RoleTwoFactor({ roleId, value, canEdit, usersWord }: { roleId: string; value: RoleTwoFactorValue; canEdit: boolean; usersWord: string }) {
  const [cid] = useState(() => crypto.randomUUID());
  const [mode, setMode] = useState(value.mode);
  const [state, action, pending] = useActionState(setRoleTwoFactorAction, {} as ActionState);
  return (
    <section className="rounded-panel border border-line bg-surface" data-testid="role-two-factor">
      <header className="border-b border-line px-4 py-3">
        <h2 className="text-h3 font-semibold text-ink">Two-factor sign-in</h2>
        <p className="text-small text-ink-3">A second step after the password: an emailed code or an authenticator app, never SMS. This role&apos;s setting wins over each person&apos;s own.</p>
      </header>
      <form action={action} className="flex flex-col gap-4 p-4">
        <input type="hidden" name="cid" value={cid} />
        <input type="hidden" name="role_id" value={roleId} />
        <fieldset disabled={!canEdit} className="flex flex-col gap-4">
          <div role="radiogroup" aria-label="Two-factor for this role" className="grid grid-cols-1 gap-2 tablet:grid-cols-3">
            {MODES.map(([k, title, text]) => (
              <label key={k} className={`flex cursor-pointer flex-col gap-1 rounded-control border p-3 ${mode === k ? "border-brand bg-brand-subtle" : "border-line hover:bg-hover"}`}>
                <span className="flex items-center gap-2 text-table font-semibold">
                  <input type="radio" name="mode" value={k} checked={mode === k} onChange={() => setMode(k)} className="qd-check" />{title}
                </span>
                <span className="text-caption text-ink-3">{text}</span>
              </label>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2">
            <div className="flex flex-col gap-2">
              <span className="qd-label">Allowed methods</span>
              <label className="flex items-center gap-2 text-table"><input type="checkbox" name="methods" value="email" defaultChecked={value.methods.includes("email")} className="qd-check" />Email code</label>
              <label className="flex items-center gap-2 text-table"><input type="checkbox" name="methods" value="app" defaultChecked={value.methods.includes("app")} className="qd-check" />Authenticator app</label>
              <span className="text-caption text-ink-3">With email only, these {usersWord} sign in with their password first; the emailed sign-in code is hidden for them.</span>
            </div>
            <label className="qd-field">
              <span className="qd-label">Remember this computer for</span>
              <span className="flex items-center gap-2">
                <input name="remember_days" type="number" min={0} max={30} defaultValue={value.rememberDays} className="qd-input figures w-24" required />
                <span className="text-table text-ink-2">days</span>
              </span>
              <span className="text-caption text-ink-3">0 asks every time. At most 30.</span>
            </label>
          </div>
          {mode === "optional" ? (
            <label className="flex items-center gap-2 text-table">
              <input type="checkbox" name="self_off" defaultChecked={value.selfOff} className="qd-check" />
              {usersWord[0]!.toUpperCase() + usersWord.slice(1)} may turn it off themselves (unless locked in on their profile)
            </label>
          ) : null}
        </fieldset>
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className="qd-btn qd-btn--secondary" disabled={pending}>Save two-factor</button>
            <FormStatus state={state} savedText="Saved. It applies from each person's next sign-in." />
          </div>
        ) : null}
      </form>
    </section>
  );
}
