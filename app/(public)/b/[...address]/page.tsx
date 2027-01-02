import type { Metadata } from "next";
import { headers } from "next/headers";
import { LinkFlow } from "@/components/booking-link/link-flow";
import { PublicFrame } from "@/components/booking-link/public-frame";
import { LINK_CODE } from "@/lib/booking-link/code";
import { currentRobotCheck } from "@/lib/booking-link/robot-check";
import { clientIp, linkRpc } from "@/lib/booking-link/server";
import { logoUrl } from "@/lib/tv/brand";
import { TROUBLE_TITLE } from "@/lib/server/trouble";
import { createT, resolveLabels, type LabelOverrides } from "@/lib/labels/format";

export const metadata: Metadata = { title: "Book", robots: { index: false, follow: false } };

interface Meta {
  ok: boolean; reason?: string; organisation_name: string; location_name: string; phone: string | null; logo_path: string | null; time_zone: string; time_format: "12h" | "24h" | null;
  provider: { id: string; name: string } | null; require_code: boolean; stop_works: boolean; country_code: unknown; today: string; dates: string[];
  labels: { organisation: LabelOverrides | null; location: LabelOverrides | null };
}

/**
 * The public booking link (03 §4, D-0482): /b/<long code>, or /b/<organisation>/<short code> for those made before. No sign-in. Without the keys
 * of the robot check it says so and takes no bookings (D-0256).
 */
export default async function BookingLinkPage({ params }: PageProps<"/b/[...address]">) {
  const { address } = await params;
  const code = address.at(-1)!;
  const slug = address.length > 1 ? address[0]! : "";
  const robot = currentRobotCheck();
  if (!robot) {
    const t = createT(resolveLabels());
    return <Closed title={t("Online {booking} is not open right now")} body={t("Ask the {organisation} to book for you.")} />;
  }
  const valid = address.length < 3 && /^[a-z0-9-]{0,40}$/.test(slug) && LINK_CODE.test(code);
  const r = valid ? await linkRpc<Meta>("link_meta", { p_slug: slug, p_code: code, p_ip: await clientIp() }) : null;
  const meta = r && r.ok && r.data.ok ? r.data : null;
  if (!meta) {
    if (r && !r.ok && r.code === "unreachable") return <Closed title={TROUBLE_TITLE} body="Wait a minute and open the link again." />;
    const limited = r && r.ok && r.data.reason === "rate_limited";
    const t = createT(resolveLabels());
    return limited
      ? <Closed title="Too many tries" body="Wait a minute and open the link again." />
      : <Closed title={t("This link is not taking {booking_plural}")} body={t("Ask the {organisation} for a current link.")} />;
  }
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const cc = typeof meta.country_code === "string" ? meta.country_code : "+91";
  return (
    <LinkFlow
      slug={slug} code={code} nonce={nonce} siteKey={robot.siteKey}
      organisation={meta.organisation_name} location={meta.location_name} phone={meta.phone ?? null} logo={logoUrl(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", meta.logo_path)} timeZone={meta.time_zone} timeFormat={meta.time_format ?? "12h"}
      provider={meta.provider} requireCode={meta.require_code} stopWorks={meta.stop_works} countryCode={/^\+\d{1,4}$/.test(cc) ? cc : "+91"} dates={meta.dates} labels={meta.labels}
    />
  );
}

function Closed({ title, body }: { title: string; body: string }) {
  return (
    <PublicFrame>
      <div className="flex flex-col gap-1 pt-16 text-center">
        <h1 className="text-h2 font-semibold tracking-tight">{title}</h1>
        <p className="text-ink-3">{body}</p>
      </div>
    </PublicFrame>
  );
}
