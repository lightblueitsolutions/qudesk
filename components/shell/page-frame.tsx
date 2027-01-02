import type { ReactNode } from "react";
import type { ShellContext } from "@/lib/context/types";
import { readClock } from "@/lib/time/clock";
import { PrintFailed } from "@/components/print/print-failed";
import { TopBar } from "./top-bar";
import { TwoFactorBanner } from "./two-factor-banner";
import { UpdatePill } from "./update-pill";

interface PageFrameProps {
  ctx: ShellContext;
  crumb: string;
  title: string;
  actions?: ReactNode;
  /** A second menu at the left, with its own scrolling, as in Settings. */
  aside?: ReactNode;
  children: ReactNode;
}

/**
 * The main column of every signed-in page: top bar, shell banners, then the workspace
 * area, which is the page's own scroll container (ux-spec §3.1, §3.3). The page column
 * fills the viewport height and ends with the footer line.
 */
export function PageFrame({ ctx, crumb, title, actions, aside, children }: PageFrameProps) {
  const updated = readClock(new Date(), { ...ctx.clock, seconds: true });
  return (
    <div className="flex h-dvh min-w-0 flex-col">
      <TopBar ctx={ctx} crumb={crumb} title={title} actions={actions} place={!!aside} />
      <UpdatePill builtSha={process.env.NEXT_PUBLIC_COMMIT_SHA ?? "local"} />
      {ctx.user.twoFactorBy ? <TwoFactorBanner by={ctx.user.twoFactorBy} dateFormat={ctx.clock.dateFormat} /> : null}
      <PrintFailed />
      <div className={aside ? "qd-two" : "contents"}>
      {aside}
      <main id="workspace" className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-3.5 tablet:p-5" data-testid="workspace">
        <div className="flex min-h-full flex-col gap-4">
          {children}
          <footer className="qd-page-foot mt-auto flex justify-between gap-4 pt-1 text-caption text-ink-3">
            <span>{ctx.currentLocation ? `${ctx.currentLocation.shortName} · ${ctx.currentLocation.code}` : ""}</span>
            <span>
              Updated <span className="figures">{updated.time}{updated.period ? ` ${updated.period}` : ""}</span>
            </span>
          </footer>
        </div>
      </main>
      </div>
    </div>
  );
}
