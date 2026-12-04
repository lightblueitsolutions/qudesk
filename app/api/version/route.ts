/**
 * GET /api/version: the commit this deployment was built from (07 §3.4).
 * Polled every minute by the version banner. Never cached, never touches the session,
 * so polling does not count as user activity.
 */
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(
    { sha: process.env.NEXT_PUBLIC_COMMIT_SHA ?? "local" },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
