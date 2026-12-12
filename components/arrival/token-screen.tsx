"use client";

import { MessageCircle, Minus, Plus, Printer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { setHeadcountAction, type TokenView } from "@/lib/arrival/actions";
import { Modal } from "@/components/ui/modal";
import type { createT, Labels } from "@/lib/labels/format";
import { fillTemplate, PROVIDED_TEMPLATES, waMeLink } from "@/lib/messaging/templates";
import { printInFrame, tokenPrintUrl } from "@/lib/print/print-frame";

/**
 * The token screen (03 §5.4, ux-spec 10.1 step 4): the number large, who and where, the
 * headcount stepper, the estimate as a range, reprint and WhatsApp. Enter = Done.
 */
export function TokenScreen({ t, labels, token, autoPrint, onDone, onHeadcount }: {
  t: ReturnType<typeof createT>; labels: Labels; token: TokenView; autoPrint: boolean; onDone: () => void;
  onHeadcount: (eventId: string, n: number) => void;
}) {
  const [headcount, setHeadcount] = useState(token.headcount);
  const [error, setError] = useState<string | null>(null);
  const printed = useRef(false);
  useEffect(() => {
    if (autoPrint && !printed.current) {
      printed.current = true;
      printInFrame(tokenPrintUrl(token.visit_id));
    }
  }, [autoPrint, token.visit_id]);

  async function change(n: number) {
    if (n < 1 || n > 50) return;
    setHeadcount(n);
    const r = await setHeadcountAction(crypto.randomUUID(), token.visit_id, n);
    if (r.ok) onHeadcount(r.data.event_id, n);
    else { setError(r.error); setHeadcount(token.headcount); }
  }

  const template = typeof token.template === "string" && token.template !== "provided" ? token.template : PROVIDED_TEMPLATES["messages.token_template"];
  const text = fillTemplate(template, labels, { organisation: token.organisation_name, location: token.location_name, token: token.token });
  const where = [token.person_name, token.provider_name, token.counter_name, token.hall_name ?? t("{Hall}")].filter(Boolean).join(" · ");

  return (
    <Modal
      open
      onClose={onDone}
      size="sm"
      title={t("{Token} issued")}
      footer={
        <>
          <button type="button" className="qd-btn qd-btn--secondary" onClick={() => printInFrame(tokenPrintUrl(token.visit_id, true))}>
            <Printer size={16} aria-hidden /> Reprint
          </button>
          {token.wa_phone ? (
            <a className="qd-btn qd-btn--secondary" href={waMeLink(token.wa_phone, text)} target="_blank" rel="noreferrer">
              <MessageCircle size={16} aria-hidden /> Send on WhatsApp
            </a>
          ) : null}
          <button type="button" className="qd-btn qd-btn--primary" onClick={onDone} autoFocus data-testid="token-done">Done</button>
        </>
      }
    >
      <div className="flex flex-col items-center gap-4 text-center" onKeyDown={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName !== "BUTTON") onDone(); }}>
        <span className="figures text-token-xl font-bold leading-none" data-testid="token-number">{token.token}</span>
        <span className="text-body text-ink-2">{where}</span>
        <div className="flex items-center gap-3">
          <span className="text-body">{t("People with this {person}")}</span>
          <button type="button" className="qd-btn qd-btn--secondary size-9 p-0" style={{ padding: 0 }} aria-label="One fewer" onClick={() => change(headcount - 1)} disabled={headcount <= 1}>
            <Minus size={16} aria-hidden />
          </button>
          <span className="figures w-8 text-h3 font-semibold" aria-live="polite">{headcount}</span>
          <button type="button" className="qd-btn qd-btn--secondary size-9 p-0" style={{ padding: 0 }} aria-label="One more" onClick={() => change(headcount + 1)} disabled={headcount >= 50}>
            <Plus size={16} aria-hidden />
          </button>
        </div>
        {error ? <span className="text-caption text-bad">{error}</span> : null}
        <div className="w-full rounded-sm border border-line bg-sunken px-2.5 py-2 text-body text-ink-2">
          {token.estimate ? (
            <>Estimated wait <strong className="text-ink">about {token.estimate.low} to {token.estimate.high} min</strong>.</>
          ) : t("No wait estimate for this {token}.")}
          {autoPrint ? " Printed automatically." : ""}
        </div>
      </div>
    </Modal>
  );
}
