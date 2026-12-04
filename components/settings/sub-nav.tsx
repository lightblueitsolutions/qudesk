import Link from "next/link";
import type { SettingsSection } from "@/lib/nav/settings";

/** Settings sub-nav (template E, ux-spec §10.15): numbered sections, 240 px. */
export function SettingsSubNav({ sections, active, organisationWord }: { sections: SettingsSection[]; active: string; organisationWord: string }) {
  return (
    <nav aria-label="Settings sections" className="flex flex-col gap-0.5 rounded-panel border border-line bg-surface p-2">
      {sections.map((s, i) => {
        const on = s.id === active;
        return (
          <Link
            key={s.id}
            href={`/settings/${s.id}`}
            aria-current={on ? "page" : undefined}
            className={`flex items-start gap-3 rounded-control px-3 py-2 text-table ${on ? "bg-brand-subtle font-semibold text-brand-text" : "text-ink-2 hover:bg-hover"}`}
          >
            <span className="figures w-5 shrink-0 text-caption text-ink-4">{String(i + 1).padStart(2, "0")}</span>
            <span className="flex flex-col">
              <span>{s.label}</span>
              {s.organisationLevel ? <span className="text-caption text-ink-4">{organisationWord}</span> : null}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
