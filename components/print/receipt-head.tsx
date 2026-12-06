import { phoneText } from "@/lib/print/phone-text";
import { headLines, type HeadData, type TokenFields } from "@/lib/print/token-fields";
import { logoUrl } from "@/lib/tv/brand";

const countryName = (code: string) => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
};

/**
 * The receipt head (owner layout D-0126), centred at the top of every print: the ticked
 * logos, then the location name in English and the local language, the ticked address
 * parts, and the phone number. The location's own details only.
 */
export function ReceiptHead({ head, fields }: { head: HeadData | null; fields: TokenFields }) {
  if (!head) return null;
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const logos = [fields.head_location_logo ? logoUrl(base, head.location_logo) : null, fields.head_organisation_logo ? logoUrl(base, head.organisation_logo) : null]
    .filter((u): u is string => !!u);
  const lines = headLines(head, fields, countryName);
  if (!logos.length && !lines.length) return null;
  return (
    <header className="head">
      {logos.length ? (
        <div className="logos">
          {/* eslint-disable-next-line @next/next/no-img-element -- public logo from Storage, printed as uploaded */}
          {logos.map((u) => <img key={u} src={u} alt="" />)}
        </div>
      ) : null}
      {lines.map((l, i) => <div key={i} className={`h-${l.kind}`}>{l.kind === "phone" ? phoneText(l.text) : l.text}</div>)}
    </header>
  );
}
