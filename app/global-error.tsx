"use client";

import { useEffect } from "react";
import "./globals.css";

/**
 * Last-resort error page when the root layout itself fails. Reports the error to
 * monitoring (D-0153) with personal data scrubbed, and offers a reload.
 */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    void import("@sentry/nextjs").then((Sentry) => Sentry.captureException(error));
  }, [error]);

  return (
    <html lang="en">
      <body className="qd">
        <main className="qd-bare">
          <div className="qd-bare__card">
            <h1 className="text-h2 font-semibold text-ink">Something went wrong</h1>
            <p className="text-ink-2">The page could not load. Your work is saved; try again.</p>
            {error.digest ? <p className="text-small text-ink-3">Reference {error.digest}</p> : null}
            <button type="button" className="qd-btn qd-btn--primary w-full" onClick={() => window.location.reload()}>Reload</button>
          </div>
        </main>
      </body>
    </html>
  );
}
