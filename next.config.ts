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
  // The built-in TV voice clips (D-0106) change only with a new build: cache them a day.
  async headers() {
    return [
      // Answers that Next gives by itself on the console's address (D-0363). Its pages set their own.
      { source: "/:path*", has: [{ type: "host", value: "product\\.admin\\.console\\..+" }],
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }, { key: "Cache-Control", value: "no-store" }, { key: "Referrer-Policy", value: "no-referrer" }] },
      { source: "/voice/system/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }] },
    ];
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
