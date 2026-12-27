import type { ReactNode } from "react";
import { phoneText } from "@/lib/print/phone-text";
import { footLines, headLines, type HeadData, type TokenFields } from "@/lib/print/token-fields";
import { logoUrl } from "@/lib/tv/brand";

const countryName = (code: string) => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
};

/**
 * The one layout of everything that prints on 80 mm (v8.1 §8.14, D-0463): the letterhead's head, what the print is about,
 * the letterhead's foot, and "Reprint" on a second copy. No print makes its own head or foot. On paper that already
 * carries a printed letterhead both stay blank and keep their place.
 */
export function Receipt({ head, fields, reprint = false, children }: { head: HeadData | null; fields: TokenFields; reprint?: boolean; children: ReactNode }) {
  const foot = head ? footLines(head, fields, phoneText) : [];
  const blank = fields.preprinted ? "blank" : undefined;
  return (
    <>
      <div className={blank}><ReceiptHead head={head} fields={fields} /></div>
      {children}
      {foot.length ? <div className={`foot letterfoot ${blank ?? ""}`}>{foot.map((x, i) => <div key={i}>{x}</div>)}</div> : null}
      {reprint ? <div className="foot">Reprint</div> : null}
    </>
  );
}

/**
 * The receipt head (owner layout D-0126), centred at the top of every print: the ticked
 * logos, then the location name in English and the local language, the ticked address
 * parts, and the phone number. The location's own details only.
 */
function ReceiptHead({ head, fields }: { head: HeadData | null; fields: TokenFields }) {
  if (!head) return null;
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const logos = [fields.head_location_logo ? logoUrl(base, head.location_logo) : null, fields.head_organisation_logo ? logoUrl(base, head.organisation_logo) : null]
    .filter((u): u is string => !!u);
  const lines = headLines(head, fields, countryName);
  if (!logos.length && !lines.length) return null;
  return (
    <header className="head">
      {logos.length ? (
        <div className={`logos ${fields.logo_position}`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- public logo from Storage, printed as uploaded */}
          {logos.map((u) => <img key={u} src={u} alt="" />)}
        </div>
      ) : null}
      {lines.map((l, i) => <div key={i} className={`h-${l.kind}`}>{l.kind === "phone" ? phoneText(l.text) : l.text}</div>)}
    </header>
  );
}
