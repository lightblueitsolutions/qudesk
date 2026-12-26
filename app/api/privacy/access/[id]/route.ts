import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { rpc } from "@/lib/server/rpc";

/**
 * The access file for one data request (07 §5): everything held for that visitor, as JSON.
 * The database checks privacy.manage and audits the export by id. Only a press of the button makes
 * it (POST): a link that a browser or a chat opens by itself does not, and nothing here closes the
 * request (D-0343).
 */
export async function POST(_req: NextRequest, { params }: RouteContext<"/api/privacy/access/[id]">) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return new NextResponse("not_found", { status: 404 });
  const r = await rpc("data_request_access", { p_request_id: id.data });
  if (!r.ok) return new NextResponse(r.code, { status: r.code === "forbidden" ? 403 : 404 });
  return new NextResponse(JSON.stringify(r.data, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="data-request-${id.data.slice(0, 8)}.json"`,
      "cache-control": "no-store",
    },
  });
}
