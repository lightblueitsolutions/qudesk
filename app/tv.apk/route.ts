import { appFileUrl, TV_APP } from "@/lib/app-files/files";

/**
 * The short address that is typed on a TV (D-0113, D-0403). It leads to the TV app of this
 * version of QuDesk. Only an app signed with the permanent key is ever put there, because a TV
 * can't update an app that was signed with another key.
 */
export async function GET() {
  const url = appFileUrl(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", TV_APP.path);
  const there = await fetch(url, { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false);
  if (there) return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store" } });
  return new Response("The TV app is not ready for download yet. Until then, open /tv in the TV's own browser.", {
    status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export const dynamic = "force-dynamic";
