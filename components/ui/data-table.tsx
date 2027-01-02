import { Fragment, type ReactNode } from "react";
import { Table } from "./panel";
import { SkeletonRows, SkeletonText } from "./skeleton";

/**
 * The shared list (v8.1 §25.8, D-0461). Without rows yet it shows grey ones; while a new answer is on its way the old rows
 * stay, dimmed; each row keeps its own key, so only the changed one is drawn again.
 */
export function DataTable<R>({ head, rows, keyOf, row, empty, busy = false, expect = 6, testId }: {
  head: ReactNode[]; rows: readonly R[] | null; keyOf: (r: R) => string; /** The cells of one row. */ row: (r: R) => ReactNode;
  empty: ReactNode; busy?: boolean; /** Grey rows to show before the first answer. */ expect?: number; testId?: string;
}) {
  return (
    <div aria-busy={busy || rows === null || undefined} className={busy ? "opacity-60 transition-opacity" : undefined} data-testid={testId}>
      <Table head={head} empty={rows && !rows.length ? empty : undefined}>
        {rows === null ? <SkeletonRows rows={expect} columns={head.length} /> : rows.map((r) => <tr key={keyOf(r)}>{row(r)}</tr>)}
      </Table>
    </div>
  );
}

export function DataList<R>({ rows, keyOf, item, empty, busy = false, expect = 4, className = "divide-y divide-line" }: {
  rows: readonly R[] | null; keyOf: (r: R) => string; item: (r: R) => ReactNode; empty: ReactNode; busy?: boolean; expect?: number; className?: string;
}) {
  if (rows && !rows.length) return <Fragment>{typeof empty === "string" ? <p className="px-4 py-8 text-center text-table text-ink-3">{empty}</p> : empty}</Fragment>;
  return (
    <ul aria-busy={busy || rows === null || undefined} className={`${className} ${busy ? "opacity-60 transition-opacity" : ""}`}>
      {rows === null ? Array.from({ length: expect }, (_, i) => <li key={i} className="px-4 py-3"><SkeletonText /></li>) : rows.map((r) => <li key={keyOf(r)}>{item(r)}</li>)}
    </ul>
  );
}
