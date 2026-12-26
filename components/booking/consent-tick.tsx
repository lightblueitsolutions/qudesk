"use client";

import { useState } from "react";
import { CONSENT_LINE } from "@/lib/booking/consent-line";
import type { createT } from "@/lib/labels/format";

/**
 * Consent at the desk (07 §5, D-0341): the line to read out, and a tick that says the visitor agreed.
 * It starts empty, belongs to one mobile number and is empty again for the next. The tick is
 * never needed to go on: without it nothing is recorded and no automatic message is sent.
 */
export function useConsentTick(mobile: string | null) {
  const [agreedFor, setAgreedFor] = useState<string | null>(null);
  return { mobile, agreed: mobile !== null && agreedFor === mobile, tick: (on: boolean) => setAgreedFor(on ? mobile : null) };
}

/** Give it to the pop-up as `pinned`: beside the big button, or nobody would tick it. */
export function ConsentTick({ t, organisationName, consent }: { t: ReturnType<typeof createT>; organisationName: string; consent: ReturnType<typeof useConsentTick> }) {
  if (consent.mobile === null) return null;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-caption text-ink-3">{t(CONSENT_LINE, { org: organisationName })}</p>
      <label className="flex items-start gap-2 text-table">
        <input type="checkbox" className="qd-check mt-0.5" checked={consent.agreed} onChange={(e) => consent.tick(e.target.checked)} data-testid="consent-tick" />
        <span>{t("Read out and agreed. While this is off, the {person} gets no automatic messages.")}</span>
      </label>
    </div>
  );
}
