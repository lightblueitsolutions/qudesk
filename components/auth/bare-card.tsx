import type { ReactNode } from "react";

/** Template J (ux-spec §10.17): centred 400 px card on the canvas, no shell. */
export function BareCard({ children, showProduct = false }: { children: ReactNode; showProduct?: boolean }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-page p-6">
      {showProduct ? (
        // eslint-disable-next-line @next/next/no-img-element -- static SVG asset from the design system
        <img src="/brand/qudesk-lockup-horizontal.svg" alt="QuDesk" height={28} className="h-7 w-auto" />
      ) : null}
      <div className="w-full max-w-100 rounded-dialog border border-line bg-surface p-6">{children}</div>
      {showProduct ? <p className="text-caption text-ink-4">QuDesk · {new Date().getFullYear()}</p> : null}
    </main>
  );
}
