import type { ReactNode } from "react";
import { VersionBanner } from "@/components/shell/version-banner";

/** Page column for platform console pages: a plain top bar and the workspace. */
export function PlatformFrame({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-dvh min-w-0 flex-col">
      <header className="flex h-top shrink-0 items-center gap-3 border-b border-line bg-surface px-6">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-caption text-ink-3">Platform console</span>
          <h1 className="truncate text-h1 font-semibold text-ink">{title}</h1>
        </div>
        {actions}
      </header>
      <VersionBanner builtSha={process.env.NEXT_PUBLIC_COMMIT_SHA ?? "local"} />
      <main className="min-h-0 flex-1 overflow-y-auto p-3 tablet:p-6"><div className="flex flex-col gap-4">{children}</div></main>
    </div>
  );
}
