"use client";

import { startTransition, useActionState, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ActionState } from "@/lib/admin/actions";
import { confirmAuthenticatorAction, newBackupCodesAction, setMyTwoFactorAction, startAuthenticatorAction, type AuthenticatorStart } from "@/lib/auth/two-factor-actions";
import { CodeInput } from "@/components/auth/code-input";
import { FreshStep } from "@/components/auth/second-step-form";
import { CopyButton } from "@/components/settings/copy-button";
import { FormStatus } from "@/components/ui/form-status";

export interface MyTwoFactor {
  mode: "off" | "optional" | "mandatory"; applies: boolean; user_on: boolean; locked: boolean; methods: ("email" | "app")[];
  remember_days: number; may_turn_off: boolean; may_turn_on: boolean; has_app: boolean; backup_codes: boolean; backup_codes_left: number;
  /** A method is ready. set_up_by: until when their role lets them carry on without. fresh: a second step was given in the last minutes. */
  set_up: boolean; set_up_by: string | null; mail_reaches: boolean; fresh: boolean;
}

const WHY_APP = "An authenticator app opens your account, so setting one up needs a fresh code from you.";
const WHY_OFF = "This makes signing in to your account weaker, so it needs a fresh code from you.";
const WHY_CODES = "Backup codes open your account, so making new ones needs a fresh code from you.";

/** Two-factor sign-in in My profile (v6.1 §5.7, D-0197..D-0200). */
export function TwoFactorCard({ s }: { s: MyTwoFactor }) {
  const router = useRouter();
  /** What waits for a fresh second step (D-0287). */
  const [prove, setProve] = useState<{ why: string; then?: () => void } | null>(null);
  const [proved, setProved] = useState(false);
  const [setup, setSetup] = useState<AuthenticatorStart | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [codesError, setCodesError] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** The switch-off that waits for the fresh code. */
  const waiting = useRef<FormData | null>(null);
  const [toggle, toggleAction, togglePending] = useActionState(async (prev: ActionState, f: FormData) => {
    f.set("cid", crypto.randomUUID()); // each change is a new one
    const r = await setMyTwoFactorAction(prev, f);
    if (r.code !== "second_step_needed") return r;
    setProved(false);
    waiting.current = f;
    setProve({ why: WHY_OFF });
    return {};
  }, {} as ActionState);
  const [confirm, confirmAction, confirmPending] = useActionState(async (prev: ActionState, f: FormData) => {
    const r = await confirmAuthenticatorAction(prev, f);
    if (r.ok) { setSetup(null); router.refresh(); }
    if (r.code === "second_step_needed") { setSetup(null); setProved(false); setProve({ why: WHY_APP, then: () => void openSetup() }); return {}; }
    return r;
  }, {} as ActionState);

  const status = s.mode === "off" ? "Not used for your role."
    : s.applies ? (s.mode === "mandatory" ? "On. Your role requires it." : s.locked ? "On. Your administrator turned it on for you." : "On.")
    : "Off.";
  const methods = s.methods.map((m) => (m === "email" ? "an emailed code" : "the authenticator app")).join(" or ");
  const mailAllowed = s.methods.includes("email") && s.mail_reaches && s.mode !== "off";
  const appAllowed = s.methods.includes("app") && s.mode !== "off";

  const openSetup = async () => { setBusy(true); setSetup(await startAuthenticatorAction()); setBusy(false); };
  const makeCodes = async () => {
    setBusy(true);
    const r = await newBackupCodesAction();
    setBusy(false);
    if (r.code === "second_step_needed") { setProved(false); setProve({ why: WHY_CODES, then: () => void makeCodes() }); return; }
    setCodes(r.codes ?? null); setCodesError(r.error);
  };
  // Whoever can already prove who they are does that first: an open screen is not enough (D-0287).
  const canProve = s.has_app || mailAllowed;
  const first = (why: string, then: () => void) => (canProve && !s.fresh && !proved ? setProve({ why, then }) : then());

  return (
    <div className="flex flex-col gap-4 text-table" data-testid="two-factor">
      <div>
        <p><span className="font-semibold">{status}</span>{s.mode !== "off" ? <> After your password you enter {methods}.</> : null}</p>
        {s.applies && s.remember_days > 0 ? <p className="text-caption text-ink-3">This computer is remembered for {s.remember_days} day{s.remember_days === 1 ? "" : "s"} after you confirm.</p> : null}
      </div>

      {prove ? (
        <FreshStep why={prove.why} onDone={() => { const next = prove.then; setProve(null); setProved(true); next?.(); const f = waiting.current; waiting.current = null; if (f && prove.why === WHY_OFF) startTransition(() => toggleAction(f)); router.refresh(); }} />
      ) : null}

      {s.mode !== "off" && !s.set_up && mailAllowed && !prove ? (
        <div className="flex flex-col items-start gap-2 border-t border-line pt-3">
          <p className="font-semibold">Set it up</p>
          <p className="text-ink-2">Confirm once that an emailed code reaches you. You can add the authenticator app after that.</p>
          <button type="button" className="qd-btn qd-btn--primary qd-btn--sm" onClick={() => setProve({ why: "Once this code is confirmed, two-factor sign-in is set up for you." })}>Set up with an emailed code</button>
        </div>
      ) : null}

      {(s.may_turn_on && !s.user_on && s.set_up) || (s.may_turn_off && s.user_on) ? (
        <form action={toggleAction} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="on" value={s.user_on ? "false" : "true"} />
          <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={togglePending}>
            {s.user_on ? "Turn two-factor off" : "Turn two-factor on"}
          </button>
          <FormStatus state={toggle} />
        </form>
      ) : null}

      {appAllowed ? (
        <div className="flex flex-col gap-2 border-t border-line pt-3">
          <p className="font-semibold">Authenticator app</p>
          <p className="text-ink-2">{s.has_app ? "Set up. Setting it up again replaces the old one." : "Not set up. Use any authenticator app, for example on your phone."}</p>
          {setup ? (
            <form action={confirmAction} className="flex max-w-sm flex-col gap-3">
              <input type="hidden" name="sealed" value={setup.sealed} />
              <div className="w-fit rounded-control border border-line bg-white p-2" role="img" aria-label="QR code for the authenticator app" dangerouslySetInnerHTML={{ __html: setup.qr }} />
              <p className="text-caption text-ink-3">Or type this key: <span className="select-all font-mono text-ink-2">{setup.key}</span></p>
              <span className="text-caption text-ink-3">Then enter the 6-digit code the app shows</span>
              <CodeInput name="code" autoFocus />
              <div className="flex flex-wrap items-center gap-2">
                <button type="submit" className="qd-btn qd-btn--primary qd-btn--sm" disabled={confirmPending}>Confirm</button>
                <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => setSetup(null)}>Cancel</button>
                <FormStatus state={confirm} savedText="Authenticator set up." />
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm w-fit" disabled={busy}
                onClick={() => first(WHY_APP, () => void openSetup())}>
                {s.has_app ? "Set up again" : "Set up authenticator app"}
              </button>
              <FormStatus state={confirm} savedText="Authenticator set up." />
            </div>
          )}
        </div>
      ) : null}

      {s.backup_codes ? (
        <div className="flex flex-col gap-2 border-t border-line pt-3">
          <p className="font-semibold">Backup codes</p>
          {s.backup_codes_left === 0 && !codes ? (
            <p className="qd-banner qd-banner--warn" role="status">You have no backup codes. Make them now: without your phone or email they are the only way in.</p>
          ) : null}
          <p className="text-ink-2">For when you cannot use your phone. Each works once. {s.backup_codes_left} left. A new set cancels the old one.</p>
          {codes ? (
            <div className="flex flex-col gap-2">
              <p className="text-caption text-warn">Save these now. They are not shown again.</p>
              <ul className="grid w-fit grid-cols-2 gap-x-6 gap-y-1 font-mono" data-testid="backup-codes">{codes.map((c) => <li key={c} className="select-all">{c}</li>)}</ul>
              <div className="flex flex-wrap items-center gap-2">
                <CopyButton value={codes.join("\n")} label="Copy the backup codes" />
                <a className="qd-btn qd-btn--ghost qd-btn--sm" download="qudesk-backup-codes.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(`QuDesk backup codes. Each works once.\n\n${codes.join("\n")}\n`)}`}>Download</a>
              </div>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm w-fit" disabled={busy}
              onClick={() => first(WHY_CODES, () => void makeCodes())}>
              Make new backup codes
            </button>
            {codesError ? <p className="text-small text-bad" role="alert">{codesError}</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
