import { MapPin } from "lucide-react";
import { chooseLocationAction } from "@/app/actions/admin";
import type { ShellLocation } from "@/lib/context/types";

/**
 * Organisation and location selector in the top bar (07 §3.4, D-0009, D-0129): the only place
 * the organisation's name shows in the signed-in app, then the location's short name and ID,
 * labelled with the tenant's word. A single-location user sees a plain chip.
 */
export function LocationPicker({ organisationName, current, locations, label }: {
  organisationName: string; current: ShellLocation; locations: ShellLocation[]; label: string;
}) {
  const chip = (
    <>
      <MapPin size={16} strokeWidth={1.75} aria-hidden />
      <span className="hidden max-w-40 truncate font-semibold text-ink desktop:inline" data-testid="organisation-name">{organisationName}</span>
      <span className="hidden text-ink-4 desktop:inline" aria-hidden>·</span>
      <span className="hidden max-w-32 truncate desktop:inline" title={current.name}>{current.shortName}</span>
      <span className="figures text-ink-3">{current.code}</span>
    </>
  );
  if (locations.length < 2) {
    return <span className="hidden h-8 items-center gap-1.5 rounded-control border border-line px-2.5 text-small text-ink-2 tablet:inline-flex" data-testid="location-chip">{chip}</span>;
  }
  return (
    <details className="relative hidden tablet:block" data-testid="location-picker">
      <summary className="flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-control border border-line px-2.5 text-small text-ink-2 hover:bg-hover" aria-label={`${organisationName}, ${label}: ${current.name}`}>
        {chip}
      </summary>
      <div className="absolute right-0 z-[var(--z-tooltip)] mt-1 w-72 rounded-panel border border-line bg-surface p-1 shadow-menu" role="menu">
        <p className="truncate px-3 pt-1.5 text-small font-semibold text-ink">{organisationName}</p>
        <p className="px-3 pb-1.5 text-caption text-ink-3">{label}</p>
        {locations.map((l) => (
          <form key={l.id} action={chooseLocationAction}>
            <input type="hidden" name="location_id" value={l.id} />
            <button type="submit" role="menuitemradio" aria-checked={l.id === current.id} className={`flex w-full items-center gap-2 rounded-control px-3 py-2 text-left text-table hover:bg-hover ${l.id === current.id ? "font-semibold text-ink" : "text-ink-2"}`}>
              <span className="figures w-12 text-ink-3">{l.code}</span>
              <span className="truncate">{l.name}</span>
            </button>
          </form>
        ))}
      </div>
    </details>
  );
}
