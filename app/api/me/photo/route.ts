import { NextResponse } from "next/server";
import { rpc } from "@/lib/server/rpc";

/** The signed-in person's own photo (D-0465). The address changes with every new photo, so the browser may keep it; nothing in between may. */
export async function GET() {
  const r = await rpc<string | null>("my_photo", {});
  if (!r.ok || !r.data) return new NextResponse(null, { status: 404, headers: { "cache-control": "no-store" } });
  return new NextResponse(new Uint8Array(Buffer.from(r.data, "base64")), { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=2592000, immutable", vary: "Cookie" } });
}
