import { SHEET_REQUIRED, toCsv } from "@/lib/shifts/sheet";

/** The parts every upload sheet shares: the place to drop the file, the filled-in sample, and the wrong rows. */
export function DropFile({ label }: { label: string }) {
  return (
    <label className="flex h-30 cursor-pointer flex-col items-center justify-center gap-2 rounded-panel border border-dashed border-line-strong text-table text-ink-2">
      <span>{label}</span>
      <input type="file" name="file" accept=".xlsx,.csv" required className="text-caption" />
    </label>
  );
}

export function SheetSample({ sample, file, required = SHEET_REQUIRED, children }: { sample: string[][]; file: string; required?: readonly string[]; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2" data-testid="sheet-sample">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-table font-semibold text-ink">Sample sheet</h3>
        <a className="qd-btn qd-btn--secondary qd-btn--sm" download={file} data-testid="sheet-sample-download"
          href={`data:text/csv;charset=utf-8,${encodeURIComponent("\uFEFF" + toCsv(sample))}`}>Download sample (.csv)</a>
      </div>
      <div className="max-w-full overflow-x-auto rounded-panel border border-line" tabIndex={0}>
        <table className="border-collapse text-caption">
          <thead>
            <tr className="bg-sunken text-left">
              {sample[0]!.map((h) => (
                <th key={h} className="h-8 whitespace-nowrap border-b border-line px-2 font-semibold text-ink-2">
                  {h}{required.includes(h) ? <><span className="text-bad" aria-hidden> *</span><span className="sr-only"> (required)</span></> : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sample.slice(1).map((r, i) => (
              <tr key={i} className="border-b border-line last:border-b-0">
                {r.map((c, j) => <td key={j} className="figures h-8 whitespace-nowrap px-2 text-ink">{c}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-caption text-ink-3">{children}</p>
    </section>
  );
}

export function WrongRows({ problems, messages }: { problems?: { row: number; column: string | null; problem: string }[]; messages: Record<string, string> }) {
  if (!problems?.length) return null;
  return (
    <table className="w-full border-collapse text-table">
      <thead><tr className="border-b border-line text-left text-caption text-ink-3"><th className="h-9 px-2">Row</th><th className="px-2">Column</th><th className="px-2">Problem</th></tr></thead>
      <tbody>
        {problems.map((p, i) => (
          <tr key={i} className="border-b border-line">
            <td className="figures h-10 px-2">{p.row}</td>
            <td className="figures px-2">{p.column ?? "—"}</td>
            <td className="px-2">{messages[p.problem] ?? p.problem}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
