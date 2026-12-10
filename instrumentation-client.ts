import * as Sentry from "@sentry/nextjs";
import { baseOptions, TUNNEL_PATH } from "@/lib/monitoring/sentry-options";

// Browser error monitoring (D-0153): errors and a 5% trace sample; session replay is not loaded.
Sentry.init({
  ...baseOptions,
  tunnel: TUNNEL_PATH,
  sendClientReports: false,
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
