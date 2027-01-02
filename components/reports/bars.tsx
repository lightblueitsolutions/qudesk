/** Flat bars with the value beside each (ux-spec 6.30, D-0490). `line`: a mark at one value, such as the median of all. */
export function HBars({ rows, max, line }: { rows: { key: string; label: string; value: number; text: string; high?: boolean }[]; max: number; line?: number | null }) {
  return (
    <div className="qd-hbars">
      {rows.map((r) => (
        <div key={r.key} className="qd-hbar">
          <span className="truncate" title={r.label}>{r.label}</span>
          <span className="qd-hbar__bar" title={`${r.label}: ${r.text}`}>
            <i className={r.high ? "is-high" : undefined} style={{ width: `${Math.min(100, (100 * Math.abs(r.value)) / max)}%` }} />
            {line ? <u aria-hidden style={{ left: `${Math.min(100, (100 * line) / max)}%` }} /> : null}
          </span>
          <span className="qd-hbar__n">{r.text}</span>
        </div>
      ))}
    </div>
  );
}
