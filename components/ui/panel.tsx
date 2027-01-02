import type { ReactNode } from "react";
import { asCards } from "./table-labels";

/** A card: title with an optional quiet line under it, buttons on the right, then the body (D-0490). */
export function Panel({ id, title, meta, actions, foot, children, className = "", bodyClassName }: {
  id?: string;
  title?: ReactNode; meta?: ReactNode; actions?: ReactNode; /** A quiet last line under a rule. */ foot?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string;
}) {
  return (
    <section id={id} className={`flex min-w-0 flex-col rounded-panel border border-line bg-surface shadow-card ${className}`}>
      {title ? (
        <div className="flex flex-wrap items-start gap-x-2.5 gap-y-2 px-4 pt-3.5 pb-2.5">
          <div className="flex min-w-0 flex-1 flex-col">
            <h2 className="text-h3 font-semibold tracking-tight text-ink">{title}</h2>
            {meta ? <p className="mt-0.5 text-small text-ink-3">{meta}</p> : null}
          </div>
          {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={bodyClassName ?? (title ? "px-4 pt-1.5 pb-4" : "p-4")}>{children}</div>
      {foot ? <div className="border-t border-line px-4 py-2.5 text-small text-ink-3">{foot}</div> : null}
    </section>
  );
}

export function Badge({ tone = "neutral", dot = false, children }: { tone?: "neutral" | "ok" | "warn" | "bad" | "info" | "brand" | "black" | "outline"; dot?: boolean; children: ReactNode }) {
  const tones = {
    neutral: "bg-sunken text-ink",
    ok: "bg-ok-bg text-ok",
    warn: "bg-warn-bg text-warn",
    bad: "bg-bad-bg text-bad",
    info: "bg-info-bg text-info",
    brand: "bg-brand-subtle text-brand-text",
    black: "bg-ink text-ink-inverse",
    outline: "border border-line-control text-ink",
  } as const;
  return (
    <span className={`inline-flex h-5.5 shrink-0 items-center gap-1.25 whitespace-nowrap rounded-full px-2 text-caption font-medium ${tones[tone]}`}>
      {dot ? <span aria-hidden className="size-1.75 rounded-full bg-current" /> : null}
      {children}
    </span>
  );
}

/** The heading of a column of numbers: its words stand at the right, over the numbers. */
export interface NumHead { num: ReactNode }
export const num = (label: ReactNode): NumHead => ({ num: label });
const isNum = (h: ReactNode | NumHead): h is NumHead => typeof h === "object" && h !== null && "num" in h;

/**
 * `hideAction`: the last column holds buttons; its name is read out but not shown. `compare`: a table to read down its
 * columns; on a phone it keeps them and scrolls with the first one standing still, where any other table turns its rows into cards.
 */
export function Table({ head, children, empty, hideAction = false, compare = false, testId }: {
  head: (ReactNode | NumHead)[]; children: ReactNode; empty?: ReactNode; hideAction?: boolean; compare?: boolean; testId?: string;
}) {
  const words = head.map((h) => (isNum(h) ? h.num : h));
  return (
    <div className="relative overflow-x-auto rounded-b-panel" tabIndex={0}>
      <table {...(compare ? { className: "qd-tbl qd-tbl--cmp" } : asCards(words))} data-testid={testId}>
        <thead>
          <tr>
            {words.map((h, i) => <th key={i} className={isNum(head[i]) ? "r" : undefined}>{hideAction && i === words.length - 1 ? <span className="sr-only">{h}</span> : h}</th>)}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
      {empty ? <div className="px-5 py-9 text-center text-table text-ink-3">{empty}</div> : null}
    </div>
  );
}

/** A table cell. `nowrap` keeps short values (numbers, badges, buttons) on one line. */
export function Td({ children, mono = false, nowrap = false, r = false, className = "" }: {
  children?: ReactNode; mono?: boolean; nowrap?: boolean; /** A number, at the right of its column. */ r?: boolean; className?: string;
}) {
  return <td className={`${mono ? "figures" : ""} ${mono || nowrap || r ? "whitespace-nowrap" : ""} ${r ? "r" : ""} ${className}`}>{children}</td>;
}
