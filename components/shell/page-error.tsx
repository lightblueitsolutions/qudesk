"use client";

import Link from "next/link";
import { useEffect } from "react";
import { BareCard } from "@/components/auth/bare-card";
import { RETRY_SECONDS, TROUBLE_TEXT, TROUBLE_TITLE, UNREACHABLE } from "@/lib/server/trouble";

/**
 * What stands in place of a page that failed. When the database could not be reached it says
 * so and loads the page again by itself (D-0288); any other fault is reported to monitoring
 * and offers a reload.
 */
export function PageError({ error }: { error: unknown }) {
  const digest = (error as { digest?: string } | null)?.digest;
  const unreachable = digest === UNREACHABLE;
  useEffect(() => {
    if (unreachable) {
      const h = setTimeout(() => window.location.reload(), RETRY_SECONDS * 1000);
      return () => clearTimeout(h);
    }
    void import("@sentry/nextjs").then((Sentry) => Sentry.captureException(error));
  }, [error, unreachable]);

  return (
    <BareCard>
      <div role="alert">
        <h1 className="font-display text-h1 text-ink">{unreachable ? TROUBLE_TITLE : "Something went wrong"}</h1>
        <p className="mt-2 text-body text-ink-2">{unreachable ? TROUBLE_TEXT : "This page could not load. Nothing you saved is lost."}</p>
        {!unreachable && digest ? <p className="mt-2 text-small text-ink-2">Reference {digest}</p> : null}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="qd-btn qd-btn--secondary" onClick={() => window.location.reload()}>
            {unreachable ? "Try now" : "Reload"}
          </button>
          {!unreachable ? <Link href="/" className="qd-btn qd-btn--ghost">Go to your start page</Link> : null}
        </div>
      </div>
    </BareCard>
  );
}
