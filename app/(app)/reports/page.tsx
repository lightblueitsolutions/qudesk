import { redirect } from "next/navigation";

/** Reports open on the first report (ux-spec 10.14), keeping any filters in the address. */
export default async function ReportsIndex({ searchParams }: PageProps<"/reports">) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string") q.set(k, v);
  const s = q.toString();
  redirect(`/reports/onward${s ? `?${s}` : ""}`);
}
