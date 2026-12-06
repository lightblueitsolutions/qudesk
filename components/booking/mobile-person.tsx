"use client";

import { useEffect, useRef, useState } from "react";
import { lookupMobileAction, type LookupPerson } from "@/app/actions/booking";
import type { createT } from "@/lib/labels/format";
import { formatBusinessDate } from "@/lib/time/clock";
import { nationalDigits, nationalLength, toE164 } from "@/lib/derivations/phone";

type T = ReturnType<typeof createT>;
export type PersonChoice = { kind: "existing"; id: string } | { kind: "new" } | null;

/**
 * The mobile-first start of booking and walk-in (03 §2, §5.2; D-0117): a fixed country
 * code, the national number, and an automatic lookup once the number is complete.
 * Choosing a visitor or typing a new name is open the moment the number is complete.
 */
export function useMobilePerson(locationId: string, countryCode: string) {
  const [national, setNationalRaw] = useState("");
  const [found, setFound] = useState<{ for: string; persons: LookupPerson[]; error: string | null } | null>(null);
  const [person, setPerson] = useState<PersonChoice>(null);
  const [name, setName] = useState("");
  const picked = useRef(false);
  const mobile = toE164(national, countryCode);
  const result = found && found.for === mobile ? found : null;
  const persons = result ? result.persons : null;
  const lookupError = result?.error ?? null;
  const looking = !!mobile && !result;

  const setNational = (v: string) => {
    setNationalRaw(nationalDigits(v, countryCode));
    setPerson(null); picked.current = false;
  };
  const choose = (c: PersonChoice) => { picked.current = true; setPerson(c); };

  useEffect(() => {
    if (!mobile) return;
    let alive = true;
    const h = setTimeout(async () => {
      const r = await lookupMobileAction(locationId, mobile);
      if (!alive) return;
      const list = r.ok ? r.data.persons : [];
      setFound({ for: mobile, persons: list, error: r.ok ? null : r.error });
      if (picked.current) return;
      setPerson(list.length === 1 ? { kind: "existing", id: list[0]!.id } : list.length === 0 ? { kind: "new" } : null);
    }, 250);
    return () => { alive = false; clearTimeout(h); };
  }, [mobile, locationId]);

  const personName = person?.kind === "existing" ? persons?.find((x) => x.id === person.id)?.name ?? "" : name.trim();
  const personOk = !!mobile && (person?.kind === "existing" || (person?.kind === "new" && name.trim().length > 0));
  return { national, setNational, mobile, persons, looking, lookupError, person, choose, name, setName, personName, personOk, countryCode };
}
export type MobilePerson = ReturnType<typeof useMobilePerson>;

export function MobileInput({ m, testId, autoFocus = true }: { m: MobilePerson; testId: string; autoFocus?: boolean }) {
  const [, max] = nationalLength(m.countryCode);
  return (
    <div className="flex flex-col gap-1">
      <div className="qd-mobile">
        <span className="qd-mobile__cc figures" aria-label="Country code" data-testid={`${testId}-cc`}>{m.countryCode}</span>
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

/** Visitors already under this number, and adding a new one by name, inline. */
export function PersonPicker({ m, t, nameTestId }: { m: MobilePerson; t: T; nameTestId: string }) {
  if (!m.mobile) return <span className="text-caption text-ink-3">{t("Type the mobile number to see the {person_plural} under it.")}</span>;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        {(m.persons ?? []).map((x) => (
          <button key={x.id} type="button" className="qd-opt" aria-pressed={m.person?.kind === "existing" && m.person.id === x.id}
            onClick={() => m.choose({ kind: "existing", id: x.id })} data-testid="pick-person">
            <span>{x.name ?? "—"}</span>
            <span className="qd-opt__sub">{x.last_date ? `last ${formatBusinessDate(x.last_date)}${x.last_provider ? ` · ${x.last_provider}` : ""}` : t("No {visit_plural} yet")}</span>
          </button>
        ))}
        {m.persons && m.persons.length > 0 ? (
          <button type="button" className="qd-opt" aria-pressed={m.person?.kind === "new"} onClick={() => m.choose({ kind: "new" })} data-testid="add-person">
            <span>{t("+ Add {person}")}</span>
            <span className="qd-opt__sub">name only</span>
          </button>
        ) : null}
      </div>
      {m.person?.kind === "new" || (m.persons === null && m.person === null) ? (
        <label className="qd-field">
          <span className="qd-label">{m.persons && m.persons.length > 0 ? t("New {person}'s name") : "Name"}</span>
          <input value={m.name} onChange={(e) => { m.setName(e.target.value); if (m.person === null) m.choose({ kind: "new" }); }}
            maxLength={80} className="qd-input" autoFocus={m.persons !== null && m.persons.length > 0} data-testid={nameTestId} />
        </label>
      ) : null}
    </div>
  );
}
