import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { formatPlainDate, type DateFormat } from "@/lib/time/clock";

/** On every page while somebody's days to set up two-factor run (standard §5.7, D-0287). */
export function TwoFactorBanner({ by, dateFormat }: { by: string; dateFormat: DateFormat }) {
  // A plain date, the last day where the organisation is.
  const day = formatPlainDate(by, dateFormat);
  return (
    <div className="px-3.5 pt-3.5 tablet:px-5">
      <div className="qd-banner qd-banner--warn flex-wrap" role="status" data-testid="two-factor-banner">
        <ShieldAlert size={18} aria-hidden />
        <span className="qd-banner__body">Two-factor sign-in is required for you soon. Set it up by <b>{day}</b>.</span>
        <Link href="/profile#two-factor" className="qd-btn qd-btn--primary qd-btn--sm">Set up now</Link>
      </div>
    </div>
  );
}
