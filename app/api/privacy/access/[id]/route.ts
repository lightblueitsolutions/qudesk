import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";

/**
 * The access file for one data request (07 §5): everything held for that visitor, as JSON.
 * The database checks privacy.manage and audits the export by id. Only a press of the button makes
 * it (POST): a link that a browser or a chat opens by itself does not, and nothing here closes the
 * request (D-0343). A refusal answers with its sentence, for the page to show.
 */
const refuse = async (code: string, status: number) => NextResponse.json({ error: (await failWith(code)).error }, { status });

export async function POST(_req: NextRequest, { params }: RouteContext<"/api/privacy/access/[id]">) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return refuse("not_found", 404);
  const r = await rpc("data_request_access", { p_request_id: id.data });
  if (!r.ok) return refuse(r.code, r.code === "forbidden" ? 403 : 404);
  return new NextResponse(JSON.stringify(r.data, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="data-request-${id.data.slice(0, 8)}.json"`,
      "cache-control": "no-store",
    },
  });
}

/** A page opened before this rule still holds a link: it leads to the requests, where the button is. */
export function GET(req: NextRequest) {
  return NextResponse.redirect(new URL("/settings/audit?tab=privacy", req.nextUrl.origin), 303);
}
