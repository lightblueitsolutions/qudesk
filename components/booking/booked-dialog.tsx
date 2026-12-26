"use client";

import { MessageCircle } from "lucide-react";
import { useState } from "react";
import { useDateStyle } from "@/components/ui/date-style";
import { Modal } from "@/components/ui/modal";
import { PhoneBox } from "@/components/ui/phone-input";
import { fillTemplate, PROVIDED_TEMPLATES, waMeLink } from "@/lib/messaging/templates";
import { formatDayOf, messageSpan, WRITTEN, type TimeFormat } from "@/lib/time/clock";
import type { Booked } from "@/lib/booking/actions";
import type { createT, Labels } from "@/lib/labels/format";

/** After a visit was booked or moved: the reference, large, and the message to the visitor (03 §2 step 6). */
export function BookedDialog({ t, booked, labels, countryCode, timeZone, timeFormat, phone, personName, time, onClose }: {
  t: ReturnType<typeof createT>; booked: Booked; labels: Labels; countryCode: string; timeZone: string; timeFormat: TimeFormat;
  phone: string | null; personName: string; time: (iso: string) => string; onClose: () => void;
}) {
  const dateStyle = useDateStyle();
  const [other, setOther] = useState<string | null>(null);
  const [otherCc, setOtherCc] = useState(countryCode);
  const otherE164 = other === null ? "" : `${otherCc}${other.replace(/\D/g, "").replace(/^0+/, "")}`;
  const template = typeof booked.template === "string" && booked.template !== "provided"
    ? booked.template : PROVIDED_TEMPLATES["messages.booking_reference_template"];
  const text = fillTemplate(template, labels, {
    reference: booked.reference, organisation: booked.organisation_name, location: booked.location_name,
    date: formatDayOf(booked.starts_at, timeZone, WRITTEN), bracket: messageSpan(booked, timeZone, timeFormat), provider: booked.provider_name,
  });
  const masked = phone ? `••••••${phone.slice(-4)}` : "";
  const otherValid = other !== null && /^\+[1-9][0-9]{6,14}$/.test(otherE164);
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={t("{Booking} confirmed")}
      footer={
        <>
          <button type="button" className="qd-btn qd-btn--ghost" onClick={onClose}>{"Don't send"}</button>
          {other === null ? (
            <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setOther("")}>Send to another number</button>
          ) : (
            <a className={`qd-btn qd-btn--secondary ${otherValid ? "" : "pointer-events-none opacity-50"}`} aria-disabled={!otherValid}
              href={otherValid ? waMeLink(otherE164, text) : undefined} target="_blank" rel="noreferrer" onClick={onClose}>
              Send to this number
            </a>
          )}
          {phone ? (
            <a className="qd-btn qd-btn--primary" href={waMeLink(phone, text)} target="_blank" rel="noreferrer" onClick={onClose} data-testid="send-whatsapp">
              <MessageCircle size={16} aria-hidden /> Send on WhatsApp
            </a>
          ) : null}
        </>
      }
    >
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="text-caption text-ink-3">{t("{Booking_ref}")}</span>
        <span className="figures text-ref font-bold" data-testid="booking-reference">{booked.reference}</span>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-left text-body">
          <dt className="text-ink-3">{t("{Person}")}</dt>
          <dd className="font-medium">{personName || "—"}{masked ? <span className="figures text-ink-3"> · {masked}</span> : null}</dd>
          <dt className="text-ink-3">When</dt>
          <dd className="figures font-medium">{formatDayOf(booked.starts_at, timeZone, dateStyle)}, {time(booked.starts_at)}–{time(booked.ends_at)}</dd>
          <dt className="text-ink-3">{t("{Provider}")}</dt>
          <dd className="font-medium">{booked.provider_name}</dd>
        </dl>
        {booked.no_mobile ? <span className="text-caption text-warn">{t("Flagged: {booking} without a mobile number.")}</span> : null}
        {other !== null ? (
          <label className="qd-field w-full text-left">
            <span className="qd-label">Other number</span>
            <PhoneBox dial={otherCc} onDial={setOtherCc} value={other} onValue={setOther} autoFocus />
          </label>
        ) : null}
      </div>
    </Modal>
  );
}
