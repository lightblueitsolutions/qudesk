import type { NextConfig } from "next";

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
    return [{ source: "/voice/system/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }] }];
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

export default nextConfig;
