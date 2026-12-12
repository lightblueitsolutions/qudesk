import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";

/**
 * One layout for every Settings section (D-0107). A section is:
 *   SettingsPage   – heading, one line saying what the section is for, primary actions top right
 *   SettingsCard   – a titled card per group (a table, a form, a list)
 *   OptionalCard   – a collapsed card for optional or advanced parts, marked "Optional"
 * Tables use the shared Table/Td from ui/panel, with RowActions for the buttons at the end of
 * each row and Primary for a name with a quieter second line, so cells never wrap awkwardly.
 */

export function SettingsPage({ title, description, scope, actions, children }: {
  title: ReactNode; description: ReactNode; scope?: ReactNode; actions?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className="min-w-60 flex-1">
          <h2 className="text-h2 font-semibold text-ink">{title}</h2>
          <p className="mt-0.5 max-w-180 text-table text-ink-2">{description}</p>
          {scope ? <p className="mt-1 text-caption text-ink-3">{scope}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      {children}
    </div>
  );
}

export function SettingsCard({ title, description, actions, children, flush = false, id }: {
  title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean; id?: string;
}) {
  return (
    <section id={id} className="flex min-w-0 flex-col rounded-panel border border-line bg-surface">
      {title ? (
        <div className="flex min-h-13 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-h3 font-semibold text-ink">{title}</h3>
            {description ? <p className="text-caption text-ink-3">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={flush ? "min-w-0" : "min-w-0 p-4"}>{children}</div>
    </section>
  );
}

/** A collapsed card for optional or advanced settings. Uses <details>, so it works without script. */
export function OptionalCard({ title, description, badge = "Optional", children, open = false, flush = false }: {
  title: ReactNode; description?: ReactNode; badge?: string; children: ReactNode; open?: boolean; flush?: boolean;
}) {
  return (
    <details open={open} className="group min-w-0 rounded-panel border border-line bg-surface">
      <summary className="flex min-h-13 cursor-pointer list-none items-center gap-3 rounded-panel px-4 py-3 hover:bg-hover [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden className="size-4 shrink-0 -rotate-90 text-ink-3 transition-transform group-open:rotate-0" />
        <div className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-h3 font-semibold text-ink">{title}</span>
            <span className="inline-flex h-5 items-center rounded-full border border-line px-2 text-caption text-ink-3">{badge}</span>
          </span>
          {description ? <span className="block text-caption text-ink-3">{description}</span> : null}
        </div>
      </summary>
      <div className={`border-t border-line ${flush ? "" : "p-4"}`}>{children}</div>
    </details>
  );
}

/** The buttons at the end of a table row: never wrap, right-aligned. */
export function RowActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-nowrap items-center justify-end gap-2 whitespace-nowrap">{children}</div>;
}

/** A name with an optional quieter second line (details that would otherwise need their own column). */
export function Primary({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="font-semibold text-ink">{children}</span>
      {sub ? <span className="text-caption text-ink-3">{sub}</span> : null}
    </span>
  );
}

/** A short how-to strip: numbered steps on one line where there is room. */
export function Steps({ steps }: { steps: ReactNode[] }) {
  return (
    <ol className="flex flex-wrap gap-x-6 gap-y-2 border-b border-line bg-sunken px-4 py-3 text-small text-ink-2">
      {steps.map((s, i) => (
        <li key={i} className="flex items-center gap-2">
          <span className="figures inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-surface text-caption font-semibold text-ink-3 ring-1 ring-line">{i + 1}</span>
          <span>{s}</span>
        </li>
      ))}
    </ol>
  );
}

/** A form laid out as labelled rows: label and help on the left, the control on the right. */
export function FormRow({ label, help, children }: { label: ReactNode; help?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-x-6 gap-y-2 border-b border-line px-4 py-3 last:border-0 tablet:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
      <div className="min-w-0">
        <p className="text-table font-semibold text-ink">{label}</p>
        {help ? <p className="text-caption text-ink-3">{help}</p> : null}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** A quiet note in place of an empty table or a missing prerequisite. */
export function EmptyNote({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
      <p className="text-table text-ink-3">{children}</p>
      {action}
    </div>
  );
}

/** A row of tabs inside one settings screen; each tab is a link so it survives a reload. */
export function SectionTabs({ tabs, active, label }: { tabs: { id: string; label: ReactNode; href: string }[]; active: string; label: string }) {
  return (
    <nav aria-label={label} className="-mt-1 flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((x) => (
        <Link key={x.id} href={x.href} aria-current={active === x.id ? "page" : undefined}
          className={`-mb-px shrink-0 border-b-2 px-4 py-2 text-table ${active === x.id ? "border-brand font-semibold text-brand-text" : "border-transparent text-ink-2 hover:text-ink"}`}>
          {x.label}
        </Link>
      ))}
    </nav>
  );
}
