import type { Metadata } from "next";

export const metadata: Metadata = { title: "Sign in · QuDesk" };

/** Sign in (template J). The form arrives in phase 1. */
export default function SignInPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-page p-6">
      <div className="w-full max-w-100 rounded-dialog border border-line bg-surface p-6">
        {/* eslint-disable-next-line @next/next/no-img-element -- static SVG asset from the design system */}
        <img src="/brand/qudesk-lockup-horizontal.svg" alt="QuDesk" height={32} className="h-8 w-auto" />
        <p className="mt-4 text-body text-ink-2">Sign in is being set up.</p>
      </div>
    </main>
  );
}
