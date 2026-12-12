import type { ReactNode } from "react";

/**
 * Sign-in page layout (D-0154): form on the left, QuDesk brand panel on the right.
 * On a phone the panel becomes a short band above the form. No navigation: the page is
 * also what a signed-out visitor sees at the root address.
 */
export function SignInLayout({ children, eyebrow = "Secure sign-in", title = "Welcome to QuDesk", lead = "Sign in to run your day." }: {
  children: ReactNode; eyebrow?: string; title?: string; lead?: ReactNode;
}) {
  return (
    <main className="qd-signin">
      <section className="qd-signin__main">
        <div className="qd-signin__inner">
          <p className="qd-signin__eyebrow">{eyebrow}</p>
          <h1 className="qd-signin__title">{title}</h1>
          <p className="qd-signin__lead">{lead}</p>
          <div className="qd-signin__card">{children}</div>
        </div>
      </section>
      <aside className="qd-signin__brand" aria-label="QuDesk">
        <div className="qd-signin__tile">
          {/* eslint-disable-next-line @next/next/no-img-element -- static SVG asset from the design system */}
          <img src="/brand/qudesk-icon.svg" alt="" width={200} height={200} />
        </div>
        <div>
          <p className="qd-signin__name">QuDesk</p>
          <p className="qd-signin__tagline">Calm days. Clear numbers.</p>
        </div>
      </aside>
    </main>
  );
}
