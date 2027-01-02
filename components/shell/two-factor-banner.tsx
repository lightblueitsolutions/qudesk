import Link from "next/link";
import { ShieldAlert } from "lucide-react";

/** On every page while somebody's days to set up two-factor run (standard §5.7, D-0287). */
export function TwoFactorBanner({ by }: { by: string }) {
  // A plain date, the last day where the organisation is.
  const day = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${by}T00:00:00Z`));
  return (
    <div className="px-3 pt-3 tablet:px-6">
      <div className="qd-banner qd-banner--warn flex-wrap" role="status" data-testid="two-factor-banner">
        <ShieldAlert size={18} aria-hidden />
        <span className="qd-banner__body">Two-factor sign-in is required for you soon. Set it up by <b>{day}</b>.</span>
        <Link href="/profile#two-factor" className="qd-btn qd-btn--primary qd-btn--sm">Set up now</Link>
      </div>
    </div>
  );
}
