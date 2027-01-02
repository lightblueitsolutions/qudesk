"use client";

import { CountryPrefix } from "@/components/ui/phone-input";
import { useEffect, useState } from "react";
import { lookupMobileAction, type LookupPerson } from "@/lib/booking/actions";
import type { MessageState } from "./consent-tick";
import type { createT } from "@/lib/labels/format";
import { formatBusinessDate } from "@/lib/time/clock";
import { nationalDigits, nationalLength, toE164 } from "@/lib/derivations/phone";
import { useDateStyle } from "@/components/ui/date-style";

type T = ReturnType<typeof createT>;
export type PersonChoice = { kind: "existing"; id: string } | { kind: "new" } | null;

/**
 * The mobile-first start of booking and walk-in (03 §2, §5.2; D-0117): a fixed country
 * code, the national number, and an automatic lookup once the number is complete.
 * Choosing a visitor or typing a new name is open the moment the number is complete.
 */
export function useMobilePerson(locationId: string, defaultCountryCode: string) {
  // The code starts at the {location}'s and can be changed for a number from another country (v4.1 §12.4).
  const [countryCode, setCountryCodeRaw] = useState(defaultCountryCode);
  const [national, setNationalRaw] = useState("");
  const [found, setFound] = useState<{ for: string; persons: LookupPerson[]; error: string | null; messages?: MessageState } | null>(null);
  // The desk's own pick for one number; until it picks, the default follows the lookup (D-0119).
  const [pick, setPick] = useState<{ for: string; choice: PersonChoice } | null>(null);
  const [name, setName] = useState("");
  const mobile = toE164(national, countryCode);
  const result = found && found.for === mobile ? found : null;
  const persons = result ? result.persons : null;
  const lookupError = result?.error ?? null;
  const looking = !!mobile && !result;
  const fallback: PersonChoice = persons === null ? null
    : persons.length === 0 ? { kind: "new" }
    : persons.length === 1 ? { kind: "existing", id: persons[0]!.id } : null;
  const person: PersonChoice = pick && pick.for === mobile ? pick.choice : fallback;

  const setNational = (v: string) => setNationalRaw(nationalDigits(v, countryCode));
  const setCountryCode = (c: string) => { setCountryCodeRaw(c); setNationalRaw((n) => nationalDigits(n, c)); };
  const choose = (c: PersonChoice) => { if (mobile) setPick({ for: mobile, choice: c }); };

  useEffect(() => {
    if (!mobile) return;
    let alive = true;
    const h = setTimeout(async () => {
      try {
        const r = await lookupMobileAction(locationId, mobile);
        if (alive) setFound({ for: mobile, persons: r.ok ? r.data.persons ?? [] : [], error: r.ok ? null : r.error, messages: r.ok ? { stoppedAt: r.data.stopped_at, stopWorks: r.data.stop_works } : undefined });
      } catch {
        if (alive) setFound({ for: mobile, persons: [], error: "Could not look up this number. You can still add a name." });
      }
    }, 150);
    return () => { alive = false; clearTimeout(h); };
  }, [mobile, locationId]);

  const personName = person?.kind === "existing" ? persons?.find((x) => x.id === person.id)?.name ?? "" : name.trim();
  const personOk = !!mobile && (person?.kind === "existing" || (person?.kind === "new" && name.trim().length > 0));
  return { national, setNational, mobile, persons, looking, lookupError, person, choose, name, setName, personName, personOk, countryCode, setCountryCode, messages: result?.messages };
}
export type MobilePerson = ReturnType<typeof useMobilePerson>;

export function MobileInput({ m, testId, autoFocus = true }: { m: MobilePerson; testId: string; autoFocus?: boolean }) {
  const [, max] = nationalLength(m.countryCode);
  return (
    <div className="flex flex-col gap-1">
      <div className="qd-mobile">
        <CountryPrefix dial={m.countryCode} onDial={m.setCountryCode} testId={`${testId}-cc`} />
        <input
          value={m.national}
          onChange={(e) => m.setNational(e.target.value)}
          className="qd-mobile__num figures"
          inputMode="tel"
          autoComplete="off"
          aria-label="Mobile number"
          autoFocus={autoFocus}
          maxLength={max + 6}
          data-testid={testId}
        />
      </div>
      {m.looking ? <span className="text-caption text-ink-3">Looking up…</span> : null}
      {m.lookupError ? <span className="text-caption text-bad">{m.lookupError}</span> : null}
    </div>
  );
}

/**
 * Every visitor already under this number across the organisation, to pick from, and
 * "+ Add" always beside them for another name under the same number. A number with
 * nobody under it opens the name box at once (D-0119).
 */
export function PersonPicker({ m, t, nameTestId }: { m: MobilePerson; t: T; nameTestId: string }) {
  const dateStyle = useDateStyle();
  if (!m.mobile) return <span className="text-caption text-ink-3">{t("Type the mobile number to see the {person_plural} under it.")}</span>;
  const list = m.persons ?? [];
  const adding = m.person?.kind === "new";
  return (
    <div className="flex flex-col gap-2">
      {m.persons !== null && list.length === 0 ? (
        <span className="text-caption text-ink-3" data-testid="no-person">{t("No {person} under this number yet. Type the name to add one.")}</span>
      ) : null}
      {list.length > 1 ? <span className="text-caption text-ink-3">{t("{n} {person_plural} under this number. Pick one, or add another.", { n: list.length })}</span> : null}
      <div className="flex flex-wrap gap-1.5">
        {list.map((x) => (
          <button key={x.id} type="button" className="qd-opt" aria-pressed={m.person?.kind === "existing" && m.person.id === x.id}
            onClick={() => m.choose({ kind: "existing", id: x.id })} data-testid="pick-person">
            <span>{x.name ?? "—"}</span>
            <span className="qd-opt__sub">{x.last_date ? `last ${formatBusinessDate(x.last_date, dateStyle)}${x.last_provider ? ` · ${x.last_provider}` : ""}` : t("No {visit_plural} yet")}</span>
          </button>
        ))}
        <button type="button" className="qd-opt" aria-pressed={adding} onClick={() => m.choose({ kind: "new" })} data-testid="add-person">
          <span>{t("+ Add {person}")}</span>
          <span className="qd-opt__sub">{list.length ? "another name, same number" : "name only"}</span>
        </button>
      </div>
      {adding || m.looking ? (
        <label className="qd-field">
          <span className="qd-label">{list.length > 0 ? t("New {person}'s name") : "Name"}</span>
          <input value={m.name} onChange={(e) => { m.setName(e.target.value); if (!adding) m.choose({ kind: "new" }); }}
            maxLength={80} className="qd-input" autoFocus data-testid={nameTestId} />
        </label>
      ) : null}
    </div>
  );
}

/** Total people for one token: the visitor and anyone with them (headcount on the visit, 03 §5.4; D-0119). */
export function HeadcountField({ t, value, onChange }: { t: T; value: number; onChange: (n: number) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3" data-testid="headcount">
      <span className="text-body">{t("Total people, this {person} and anyone with them")}</span>
      <span className="flex items-center gap-2">
        <button type="button" className="qd-btn qd-btn--secondary h-9 w-9 justify-center px-0" aria-label="One fewer" onClick={() => onChange(Math.max(1, value - 1))} disabled={value <= 1}>
          <span aria-hidden className="text-h3 leading-none">−</span>
        </button>
        <span className="figures w-8 text-center text-h3 font-semibold" aria-live="polite" data-testid="headcount-value">{value}</span>
        <button type="button" className="qd-btn qd-btn--secondary h-9 w-9 justify-center px-0" aria-label="One more" onClick={() => onChange(Math.min(50, value + 1))} disabled={value >= 50}>
          <span aria-hidden className="text-h3 leading-none">+</span>
        </button>
      </span>
    </div>
  );
}
