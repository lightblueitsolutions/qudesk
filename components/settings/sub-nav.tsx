import Link from "next/link";
import type { SettingsGroup, SettingsSection } from "@/lib/nav/settings";
import { ScrollActiveTab } from "./active-tab";

/**
 * Settings sub-nav (template E, ux-spec §10.15; grouped in D-0130). From 1280 px it is a
 * column of sections under a few headings; narrower (10-inch tablet, small laptops) it is
 * one scrollable row of tabs above the section, so the section keeps the full width (D-0107).
 */
export function SettingsSubNav({ sections, active, groupTitles }: {
  sections: SettingsSection[]; active: string; groupTitles: Record<SettingsGroup, string>;
}) {
  const groups: [SettingsGroup, SettingsSection[]][] = [];
  for (const s of sections) {
    const last = groups[groups.length - 1];
    if (last && last[0] === s.group) last[1].push(s);
    else groups.push([s.group, [s]]);
  }
  return (
    <nav aria-label="Settings sections"
      className="-mx-3 flex gap-1 overflow-x-auto border-b border-line px-3 pb-2 tablet:-mx-6 tablet:px-6 desktop:sticky desktop:top-0 desktop:mx-0 desktop:flex-col desktop:gap-3 desktop:self-start desktop:overflow-visible desktop:rounded-panel desktop:border desktop:bg-surface desktop:p-2">
      {groups.map(([g, list]) => (
        <div key={g} className="flex shrink-0 gap-1 desktop:flex-col desktop:gap-0.5">
          <p className="hidden px-3 pb-0.5 pt-1 text-caption font-semibold uppercase tracking-wide text-ink-4 desktop:block">{groupTitles[g]}</p>
          {list.map((s) => {
            const on = s.id === active;
            return (
              <Link
                key={s.id}
                href={`/settings/${s.id}`}
                aria-current={on ? "page" : undefined}
                className={`flex shrink-0 items-center whitespace-nowrap rounded-control px-3 py-1.5 text-table ${on ? "bg-brand-subtle font-semibold text-brand-text" : "text-ink-2 hover:bg-hover"}`}
              >
                {s.label}
              </Link>
            );
          })}
        </div>
      ))}
      <ScrollActiveTab />
    </nav>
  );
}
