import * as Sentry from "@sentry/nextjs";
import { baseOptions } from "@/lib/monitoring/sentry-options";

// Edge (proxy) error monitoring (D-0153).
Sentry.init({ ...baseOptions });
