import { redirect } from "next/navigation";
import { getShellContext } from "@/lib/context/shell";
import { firstReport } from "@/lib/permissions/reports";

/** Reports open on the first report this person may see (ux-spec 10.14, D-0151), keeping any filters in the address. */
export default async function ReportsIndex({ searchParams }: PageProps<"/reports">) {
  const [sp, ctx] = await Promise.all([searchParams, getShellContext()]);
  const first = firstReport((k) => ctx.user.isSuperAdmin || ctx.permissions.has(k)) ?? "onward";
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string") q.set(k, v);
  const s = q.toString();
  redirect(`/reports/${first}${s ? `?${s}` : ""}`);
}
