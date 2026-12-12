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
        <main style={{ maxWidth: 480, margin: "15vh auto", padding: 24, textAlign: "center" }}>
          <h1 style={{ fontSize: 22, marginBottom: 8 }}>Something went wrong</h1>
          <p style={{ marginBottom: 20 }}>The page could not load. Your work is saved; try again.</p>
          {error.digest ? <p style={{ fontSize: 12, opacity: 0.7, marginBottom: 20 }}>Reference {error.digest}</p> : null}
          <button type="button" className="qd-btn qd-btn--primary" onClick={() => window.location.reload()}>
            Reload
          </button>
        </main>
      </body>
    </html>
  );
}
