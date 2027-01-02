/** Grey blocks in the shape of what is coming (v8.1 §25.1, D-0461). One style, in app/styles/blocks.css. */

const block = (className: string, key?: number) => <span key={key} aria-hidden className={`qd-skeleton block ${className}`} />;

/** Lines of text; the last one is shorter. */
export function SkeletonText({ lines = 1, className = "" }: { lines?: number; className?: string }) {
  return <span aria-hidden className={`flex flex-col gap-2 ${className}`}>{Array.from({ length: lines }, (_, i) => block(`h-3.5 ${i === lines - 1 && lines > 1 ? "w-2/3" : "w-full"}`, i))}</span>;
}

export function SkeletonAvatar({ className = "size-8" }: { className?: string }) { return block(`shrink-0 rounded-full ${className}`); }

export function SkeletonChart({ className = "h-60" }: { className?: string }) {
  return <span aria-hidden className={`flex items-end gap-2 ${className}`}>{["h-1/3", "h-2/3", "h-1/2", "h-full", "h-3/4", "h-1/2", "h-1/4"].map((h, i) => block(`flex-1 ${h}`, i))}</span>;
}

/** A panel with a heading and lines, or whatever is put inside. */
export function SkeletonCard({ lines = 3, className = "", children }: { lines?: number; className?: string; children?: React.ReactNode }) {
  return (
    <div aria-hidden className={`flex min-w-0 flex-col rounded-panel border border-line bg-surface ${className}`}>
      <div className="flex h-13 items-center border-b border-line px-4">{block("h-4 w-40 max-w-full")}</div>
      {children ?? <div className="p-4"><SkeletonText lines={lines} /></div>}
    </div>
  );
}

export function SkeletonRows({ rows = 6, columns }: { rows?: number; columns: number }) {
  return Array.from({ length: rows }, (_, r) => (
    <tr key={r} aria-hidden>
      {Array.from({ length: columns }, (_, c) => <td key={c} className="h-11.5 border-b border-line px-3 first:pl-4 last:pr-4">{block(`h-3.5 ${c === 0 ? "w-40" : "w-20"} max-w-full`)}</td>)}
    </tr>
  ));
}
