/** What was filled in, to read out before the big button is pressed. It stands right above that button (D-0388). */
export function ReadBack({ rows }: { rows: [string, string, boolean][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-body tablet:grid-cols-[auto_1fr_auto_1fr]" data-testid="read-back">
      {rows.map(([k, v, mono]) => (
        <div key={k} className="contents">
          <dt className="text-ink-3">{k}</dt>
          <dd className={`min-w-0 break-words font-medium ${mono ? "figures" : ""}`}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
