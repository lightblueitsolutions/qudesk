import { SENTRY_DSN } from "@/lib/monitoring/sentry-options";

// Browser error monitoring (D-0153): errors and a 5% trace sample; session replay is not loaded.
// The SDK is loaded only when a DSN is set, and then as its own chunk after the page starts,
// so it is not part of first-load JavaScript (v6 §13.3 C11, D-0169).
type Sdk = typeof import("@sentry/nextjs");
let sdk: Sdk | null = null;

if (SENTRY_DSN) {
  void Promise.all([import("@sentry/nextjs"), import("@/lib/monitoring/sentry-options")]).then(([Sentry, { baseOptions, TUNNEL_PATH }]) => {
    Sentry.init({ ...baseOptions, tunnel: TUNNEL_PATH, sendClientReports: false });
    sdk = Sentry;
  });
}

export const onRouterTransitionStart: Sdk["captureRouterTransitionStart"] = (...args) => sdk?.captureRouterTransitionStart(...args);
