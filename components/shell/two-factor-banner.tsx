import Link from "next/link";
import { ShieldAlert } from "lucide-react";

/** On every page while somebody's days to set up two-factor run (standard §5.7, D-0287). */
export function TwoFactorBanner({ by, timeZone }: { by: string; timeZone: string }) {
  // The days end with the last day, so a second earlier names it.
  const day = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone }).format(new Date(new Date(by).getTime() - 1000));
  return (
    <div className="px-3 pt-3 tablet:px-6">
      <div className="qd-banner qd-banner--warn flex-wrap" role="status" data-testid="two-factor-banner">
        <ShieldAlert size={18} aria-hidden />
        <span className="qd-banner__body">Your organisation requires two-factor sign-in. Set it up by <b>{day}</b>.</span>
        <Link href="/profile#two-factor" className="qd-btn qd-btn--primary qd-btn--sm">Set up now</Link>
      </div>
    </div>
  );
}
