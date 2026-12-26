import type { ReactNode } from "react";

/** Design-system panel: 52 px header with title, optional meta and actions, then the body. */
export function Panel({ id, title, meta, actions, children, className = "", bodyClassName = "p-4" }: {
  id?: string;
  title?: ReactNode; meta?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string;
}) {
  return (
    <section id={id} className={`flex min-w-0 flex-col rounded-panel border border-line bg-surface ${className}`}>
      {title ? (
        <div className="flex min-h-13 items-center gap-3 border-b border-line px-4 py-2">
          <div className="flex min-w-0 flex-1 flex-col">
            <h2 className="truncate text-h3 font-semibold text-ink">{title}</h2>
            {meta ? <p className="truncate text-caption text-ink-3">{meta}</p> : null}
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "ok" | "warn" | "bad" | "info"; children: ReactNode }) {
  const tones = {
    neutral: "bg-sunken text-ink-2",
    ok: "bg-ok-bg text-ok",
    warn: "bg-warn-bg text-warn",
    bad: "bg-bad-bg text-bad",
    info: "bg-info-bg text-info",
  } as const;
  return <span className={`inline-flex h-5.5 shrink-0 items-center whitespace-nowrap rounded-full px-2 text-caption font-semibold ${tones[tone]}`}>{children}</span>;
}

export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: ReactNode }) {
  return (
    <div className="overflow-x-auto" tabIndex={0}>
      <table className="w-full border-collapse text-table">
        <thead>
          <tr className="border-b border-line bg-sunken text-left text-caption text-ink-3">
            {head.map((h, i) => <th key={i} className="h-10 whitespace-nowrap px-3 font-semibold first:pl-4 last:pr-4">{h}</th>)}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
      {empty ? <div className="px-4 py-8 text-center text-table text-ink-3">{empty}</div> : null}
    </div>
  );
}

/** A table cell. `nowrap` keeps short values (numbers, badges, buttons) on one line. */
export function Td({ children, mono = false, nowrap = false, className = "" }: { children?: ReactNode; mono?: boolean; nowrap?: boolean; className?: string }) {
  return <td className={`h-11.5 border-b border-line px-3 py-2 first:pl-4 last:pr-4 ${mono ? "figures text-ink-2" : ""} ${mono || nowrap ? "whitespace-nowrap" : ""} ${className}`}>{children}</td>;
}
