import Link from "next/link";
import type { SettingsSection } from "@/lib/nav/settings";
import { ScrollActiveTab } from "./active-tab";

/**
 * Settings sub-nav (template E, ux-spec §10.15): numbered sections in a 240 px column from
 * 1280 px up. Narrower (10-inch tablet, small laptops) it becomes one scrollable row of
 * tabs above the section, so the section keeps the full width (D-0107).
 */
export function SettingsSubNav({ sections, active, organisationWord }: { sections: SettingsSection[]; active: string; organisationWord: string }) {
  return (
    <nav aria-label="Settings sections"
      className="-mx-3 flex gap-1 overflow-x-auto border-b border-line px-3 pb-2 tablet:-mx-6 tablet:px-6 desktop:sticky desktop:top-0 desktop:mx-0 desktop:flex-col desktop:gap-0.5 desktop:self-start desktop:overflow-visible desktop:rounded-panel desktop:border desktop:bg-surface desktop:p-2">
      {sections.map((s, i) => {
        const on = s.id === active;
        return (
          <Link
            key={s.id}
            href={`/settings/${s.id}`}
            aria-current={on ? "page" : undefined}
            className={`flex shrink-0 items-start gap-3 whitespace-nowrap rounded-control px-3 py-2 text-table desktop:whitespace-normal ${on ? "bg-brand-subtle font-semibold text-brand-text" : "text-ink-2 hover:bg-hover"}`}
          >
            <span className="figures hidden w-5 shrink-0 text-caption text-ink-4 desktop:inline">{String(i + 1).padStart(2, "0")}</span>
            <span className="flex flex-col">
              <span>{s.label}</span>
              {s.organisationLevel ? <span className="hidden text-caption font-normal text-ink-4 desktop:inline">{organisationWord}</span> : null}
            </span>
          </Link>
        );
      })}
      <ScrollActiveTab />
    </nav>
  );
}
