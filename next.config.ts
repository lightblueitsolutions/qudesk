import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

// The commit this build came from. Vercel sets VERCEL_GIT_COMMIT_SHA at build
// time; locally we fall back to "local" so the version banner never fires.
const commitSha = process.env.VERCEL_GIT_COMMIT_SHA ?? "local";

const nextConfig: NextConfig = {
  // QuDesk screens are per user, per location and live. Nothing is cached
  // between requests, so Cache Components stays off (decision-log D-0004).
  poweredByHeader: false,
  reactStrictMode: true,
  env: {
    NEXT_PUBLIC_COMMIT_SHA: commitSha,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

// Error monitoring (D-0153). Source maps upload only when SENTRY_AUTH_TOKEN is set in the
// build environment; without it the build is unchanged and maps are not uploaded.
export default withSentryConfig(nextConfig, {
  org: "light-blue-it-solutions",
  project: "qudesk",
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  telemetry: false,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN, delete: true },
});
