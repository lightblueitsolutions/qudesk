"use client";

import { useRef, useState, type ReactNode } from "react";
import { Modal } from "@/components/ui/modal";
import { signOutAction } from "@/lib/auth/actions";
import { offlineAtHand } from "@/lib/offline/at-hand";

/**
 * Sign out (07 §3.4, D-0347): the names a front desk kept on this computer go first. With
 * check-ins still waiting to be sent it warns, and the person decides. Without internet the
 * computer is locked at once and the sign-in ends as soon as QuDesk answers. The offline page brings `load` with it: it can
 * open without internet, when nothing more can be loaded.
 */
export function SignOutForm({ children, className, load = offlineAtHand }: { children: ReactNode; className?: string; load?: typeof offlineAtHand }) {
  const form = useRef<HTMLFormElement>(null);
  const ready = useRef(false);
  const [waiting, setWaiting] = useState(0);
  const submit = () => { ready.current = true; form.current?.requestSubmit(); };
  const leave = async () => {
    setWaiting(0);
    // `FinishLeaving` has loaded it with the page already, so this works without internet too.
    const o = await load().catch(() => null);
    const desk = await o?.loadDesk().catch(() => null);
    if (!o || !desk) return submit();
    // Marked first: whoever closes the window now is still signed out as soon as QuDesk answers.
    await o.closeDesk(true).catch(() => undefined);
    if (await o.endSession()) {
      await o.hasLeft().catch(() => undefined);
      window.location.replace("/sign-in");
    } else window.location.replace("/offline-desk");
  };
  return (
    <>
      <form ref={form} action={signOutAction} className={className} onSubmit={(e) => {
        if (ready.current) return;
        e.preventDefault();
        void load().then((o) => o.unsentCount()).catch(() => 0).then((n) => (n ? setWaiting(n) : leave()));
      }}>
        {children}
      </form>
      <Modal open={waiting > 0} onClose={() => setWaiting(0)} size="sm" title="Not everything is sent yet"
        footer={<>
          <button type="button" className="qd-btn qd-btn--secondary" onClick={() => void leave()} data-testid="sign-out-anyway">Sign out anyway</button>
          <button type="button" className="qd-btn qd-btn--primary" onClick={() => setWaiting(0)}>Stay signed in</button>
        </>}>
        <p className="text-table text-ink-2">
          <span className="figures font-semibold">{waiting}</span> {waiting === 1 ? "check-in made without internet is" : "check-ins made without internet are"} still on this computer. Stay signed in until everything is sent.
          If you sign out, it stays here, locked, and is sent when somebody signs in on this computer again.
        </p>
      </Modal>
    </>
  );
}
