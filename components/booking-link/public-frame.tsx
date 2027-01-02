import type { ReactNode } from "react";

/** The page of a visitor who books online (D-0490): whose page it is, how far they are, and the step. */
export function PublicFrame({ logo, name, sub, progress, foot, testId, busy, children }: {
  logo?: ReactNode; name?: string; sub?: string; /** 0 to 100. */ progress?: number; foot?: ReactNode; testId?: string; busy?: boolean; children: ReactNode;
}) {
  return (
    <main className="qd-pub" data-testid={testId} aria-busy={busy || undefined}>
      {name ? (
        <header className={`qd-pub__head ${logo ? "flex-col items-start gap-2" : ""}`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- static SVG asset from the design system */}
          {logo ?? <img src="/brand/qudesk-icon.svg" alt="" width={40} height={40} className="size-10" />}
          <div className="min-w-0"><p className="font-semibold">{name}</p>{sub ? <h1 className="text-ink-3">{sub}</h1> : null}</div>
        </header>
      ) : null}
      {progress !== undefined ? <div className="qd-pub__bar" aria-hidden><span style={{ width: `${progress}%` }} /></div> : null}
      {children}
      {foot ? <div className="qd-pub__foot">{foot}</div> : null}
    </main>
  );
}
