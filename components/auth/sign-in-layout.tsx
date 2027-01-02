import type { ReactNode } from "react";

/** Sign-in page (D-0490): the form at the left, QuDesk's brand at the right. Also what a signed-out visitor sees at the root address. */
export function SignInLayout({ children }: { children: ReactNode }) {
  return (
    <main className="qd-signin">
      <section className="qd-signin__main">
        <div className="qd-signin__inner">
          {/* eslint-disable-next-line @next/next/no-img-element -- static SVG asset from the design system */}
          <img src="/brand/qudesk-icon.svg" alt="" width={44} height={44} className="size-11" />
          <h1 className="qd-signin__title">Welcome to QuDesk</h1>
          <p className="qd-signin__lead">Sign in to run your day.</p>
          {children}
        </div>
      </section>
      <aside className="qd-signin__brand" aria-label="QuDesk">
        {/* eslint-disable-next-line @next/next/no-img-element -- static SVG asset from the design system */}
        <img src="/brand/qudesk-wordmark-reversed.svg" alt="QuDesk" width={150} height={30} />
        <p>Calm days. Clear numbers.</p>
        <small>Secure sign-in</small>
      </aside>
    </main>
  );
}
