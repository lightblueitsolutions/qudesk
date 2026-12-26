import { after } from "next/server";
import { answer, plain } from "@/lib/console/app";
import { isConsoleHost } from "@/lib/console/host";
import { liveDeps } from "@/lib/console/live";

/**
 * The Product Admin Console (v8.1 §24, D-0363). The proxy sends every request for the console's
 * address here, and answers 404 for this path on any other address; the host is checked again.
 */
async function handle(request: Request, { params }: RouteContext<"/pac/[[...path]]">): Promise<Response> {
  if (!isConsoleHost(request.headers.get("host"))) return plain(404, "Not found");
  // From the route, not from request.url: whether that shows the typed or the inner address differs by host.
  const path = `/${((await params).path ?? []).join("/")}`;
  return answer(request, path, liveDeps((work) => after(() => work().catch((e: unknown) => console.error(`[console] after: ${e instanceof Error ? e.message : "failed"}`)))));
}

export { handle as DELETE, handle as GET, handle as HEAD, handle as OPTIONS, handle as PATCH, handle as POST, handle as PUT };
export const dynamic = "force-dynamic";
/** Longer than the longest answer of the database. */
export const maxDuration = 60;
