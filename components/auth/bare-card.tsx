import type { ReactNode } from "react";

/** Template J (ux-spec §10.17, D-0490): one card in the middle, with the QuDesk mark on top, and no menu. */
export function BareCard({ children, wide = false, forms = false }: { children: ReactNode; /** Room for two cards beside each other. */ wide?: boolean; /** Room for whole forms. */ forms?: boolean }) {
  return (
    <main className="qd-bare">
      <div className={`qd-bare__card ${forms ? "qd-bare__card--forms" : wide ? "qd-bare__card--wide" : ""}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- static SVG asset from the design system */}
        <img src="/brand/qudesk-icon.svg" alt="QuDesk" width={40} height={40} className="size-10" />
        {children}
      </div>
    </main>
  );
}
