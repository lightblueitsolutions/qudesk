import type { ReactNode } from "react";
import type { ShellContext } from "@/lib/context/types";
import { readClock } from "@/lib/time/clock";
import { TopBar } from "./top-bar";
import { VersionBanner } from "./version-banner";

interface PageFrameProps {
  ctx: ShellContext;
  crumb: string;
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}

/**
 * The main column of every signed-in page: top bar, shell banners, then the workspace
 * area, which is the page's own scroll container (ux-spec §3.1, §3.3). The page column
 * fills the viewport height and ends with the footer line.
 */
export function PageFrame({ ctx, crumb, title, actions, children }: PageFrameProps) {
  const updated = readClock(new Date(), { ...ctx.clock, seconds: true });
  return (
    <div className="flex h-dvh min-w-0 flex-col">
      <TopBar ctx={ctx} crumb={crumb} title={title} actions={actions} />
      <VersionBanner builtSha={process.env.NEXT_PUBLIC_COMMIT_SHA ?? "local"} />
      <main id="workspace" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 tablet:p-6" data-testid="workspace">
        <div className="flex min-h-full flex-col gap-4">
          {children}
          <footer className="mt-auto flex justify-between gap-4 text-caption text-ink-4">
            <span>{ctx.currentLocation ? `${ctx.currentLocation.name} · ${ctx.currentLocation.code}` : ctx.organisation.name}</span>
            <span>
              Updated <span className="figures">{updated.time}{updated.period ? ` ${updated.period}` : ""}</span>
            </span>
          </footer>
        </div>
      </main>
    </div>
  );
}
