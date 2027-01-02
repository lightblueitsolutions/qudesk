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
    <div className="flex min-w-0 flex-1 flex-col gap-4">
      <header className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className="min-w-60 flex-1">
          <h2 className="text-h2 font-semibold tracking-tight text-ink">{title}</h2>
          <p className="mt-0.5 text-ink-3">{description}{scope ? <span className="text-small"> · {scope}</span> : null}</p>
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
    <section id={id} className="flex min-w-0 flex-col rounded-panel border border-line bg-surface shadow-card">
      {title ? (
        <div className="flex flex-wrap items-start gap-x-2.5 gap-y-2 px-4 pt-3.5 pb-2.5">
          <div className="min-w-0 flex-1">
            <h3 className="text-h3 font-semibold tracking-tight text-ink">{title}</h3>
            {description ? <p className="mt-0.5 text-small text-ink-3">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={flush ? "min-w-0" : title ? "min-w-0 px-4 pt-1.5 pb-4" : "min-w-0 p-4"}>{children}</div>
    </section>
  );
}

/** A collapsed card for optional or advanced settings. Uses <details>, so it works without script. */
export function OptionalCard({ title, description, badge = "Optional", children, open = false, flush = false }: {
  title: ReactNode; description?: ReactNode; badge?: string; children: ReactNode; open?: boolean; flush?: boolean;
}) {
  return (
    <details open={open} className="group min-w-0 rounded-panel border border-line bg-surface shadow-card">
      <summary className="flex min-h-13 cursor-pointer list-none items-center gap-3 rounded-panel px-4 py-3 hover:bg-hover [&::-webkit-details-marker]:hidden">
        <div className="min-w-0 flex-1">
          <span className="text-h3 font-semibold tracking-tight text-ink">{title}</span>
          {description ? <span className="block text-small text-ink-3">{description}</span> : null}
        </div>
        <span className="inline-flex h-5.5 items-center rounded-full bg-sunken px-2 text-caption font-medium text-ink">{badge}</span>
        <ChevronDown size={16} aria-hidden className="shrink-0 text-ink-3 transition-transform group-open:rotate-180" />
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
    <ol className="qd-steps">
      {steps.map((s, i) => (
        <li key={i}><span>{s}</span></li>
      ))}
    </ol>
  );
}

/** A quiet note in place of an empty table or a missing prerequisite. */
export function EmptyNote({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-5 py-9 text-center">
      <p className="text-table text-ink-3">{children}</p>
      {action}
    </div>
  );
}

/** A row of tabs inside one settings screen; each tab is a link so it survives a reload. */
export function SectionTabs({ tabs, active, label }: { tabs: { id: string; label: ReactNode; href: string }[]; active: string; label: string }) {
  return (
    <nav aria-label={label} className="qd-tabs">
      {tabs.map((x) => (
        <Link key={x.id} href={x.href} aria-current={active === x.id ? "page" : undefined}>
          {x.label}
        </Link>
      ))}
    </nav>
  );
}
