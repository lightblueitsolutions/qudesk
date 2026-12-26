import { NextResponse } from "next/server";
import { z } from "zod";
import { APP_FILE_NAME, appFileUrl } from "@/lib/app-files/files";
import { githubKeys, isAppFilesRun } from "@/lib/app-files/github-proof";
import { placeFor } from "@/lib/app-files/place";
import { supabaseService } from "@/lib/supabase/service";

const Body = z.object({ path: z.string().regex(APP_FILE_NAME) });

/**
 * A place for one new file of the app: the built-in voice or the TV app (D-0402). Called by the
 * workflow "App files" on `main`, which proves itself with GitHub's own pass. It answers with
 * an address that takes exactly this one file, or says that the file is there. A file that is
 * there is never replaced.
 */
export async function POST(request: Request) {
  const again = (what: string, e: unknown) => {
    console.error(`[app-files] ${what}: ${e instanceof Error ? e.name : "unknown"}`);
    return NextResponse.json({ error: "try_again" }, { status: 503 });
  };
  try {
    if (!(await isAppFilesRun(request.headers.get("authorization"), Date.now(), githubKeys))) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  } catch (e) {
    return again("GitHub's keys could not be read", e);
  }
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "invalid_value" }, { status: 400 });
  try {
    const url = await placeFor(supabaseService(), body.data.path);
    return NextResponse.json(url ? { there: false, url } : { there: true });
  } catch (e) {
    return again("no place for a file", e);
  }
}

/** Leads to a file that is there. The files are public; this spares the build machines the address of the store. */
export async function GET(request: Request) {
  const path = Body.safeParse({ path: new URL(request.url).searchParams.get("path") });
  if (!path.success) return NextResponse.json({ error: "invalid_value" }, { status: 400 });
  return NextResponse.redirect(appFileUrl(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", path.data.path), 302);
}

export const dynamic = "force-dynamic";
