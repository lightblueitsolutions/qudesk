import type { ReactNode } from "react";

/**
 * Sign-in page layout (D-0151): form on the left, QuDesk brand panel on the right.
 * On a phone the panel becomes a short band above the form. No navigation: the page is
 * also what a signed-out visitor sees at the root address.
 */
export function SignInLayout({ children }: { children: ReactNode }) {
  return (
    <main className="qd-signin">
      <section className="qd-signin__main">
        <div className="qd-signin__inner">
          <p className="qd-signin__eyebrow">Secure sign-in</p>
          <h1 className="qd-signin__title">Welcome to QuDesk</h1>
          <p className="qd-signin__lead">Sign in to run your day.</p>
          <div className="qd-signin__card">{children}</div>
          <p className="qd-signin__foot">QuDesk · {new Date().getFullYear()}</p>
        </div>
      </section>
      <aside className="qd-signin__brand" aria-label="QuDesk">
        <div className="qd-signin__tile">
          {/* eslint-disable-next-line @next/next/no-img-element -- static SVG asset from the design system */}
          <img src="/brand/qudesk-icon.svg" alt="" width={136} height={136} />
        </div>
        <div>
          <p className="qd-signin__name">QuDesk</p>
          <p className="qd-signin__tagline">Calm days. Clear numbers.</p>
        </div>
      </aside>
    </main>
  );
}
