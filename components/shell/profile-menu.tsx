import { Bot, LogOut, UserRound } from "lucide-react";
import Link from "next/link";
import { SignOutForm } from "@/components/offline/sign-out-form";
import type { ShellUser } from "@/lib/context/types";
import { formatText, type Labels } from "@/lib/labels/format";
import { initials } from "@/lib/shifts/board";

/**
 * Profile menu in the top bar (v6.1 §9.2, D-0208): the signed-in user's name, role and
 * employee ID, a link to My profile, AI Assistant when the user may connect one (§22.6), and Sign out. Shown at every width, so a phone always
 * has Sign out one tap from any page.
 */
export function ProfileMenu({ user, labels }: { user: ShellUser; labels: Labels }) {
  const role = formatText(user.roleName, labels);
  return (
    <details className="relative" data-testid="profile-menu">
      <summary
        className="flex size-11 cursor-pointer list-none items-center justify-center rounded-full hover:bg-hover tablet:size-9"
        title={user.fullName}
      >
        <span className="sr-only">{`Profile: ${user.fullName}`}</span>
        {user.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- avatar served resized from storage
          <img src={user.avatarUrl} alt="" className="size-8 rounded-full border border-line-strong object-cover" />
        ) : (
          <span className="flex size-8 items-center justify-center rounded-full bg-brand-subtle text-caption font-semibold text-brand-text" aria-hidden>
            {initials(user.fullName)}
          </span>
        )}
      </summary>
      <div className="absolute right-0 z-[var(--z-tooltip)] mt-1 w-64 rounded-panel border border-line bg-surface p-1 shadow-menu">
        <div className="px-3 py-2">
          <p className="truncate text-body font-semibold text-ink" data-testid="profile-menu-name">{user.fullName}</p>
          <p className="truncate text-caption text-ink-3" data-testid="profile-menu-role">{role}</p>
          {user.employeeId ? <p className="figures truncate text-caption text-ink-3">{user.employeeId}</p> : null}
        </div>
        <div className="my-1 border-t border-line" />
        <Link href="/profile" className="flex h-10 items-center gap-2 rounded-control px-3 text-table text-ink-2 hover:bg-hover">
          <UserRound size={16} strokeWidth={1.75} aria-hidden />
          My profile
        </Link>
        {user.aiAssistant ? (
          <Link href="/profile/ai-assistant" data-testid="profile-menu-ai" className="flex h-10 items-center gap-2 rounded-control px-3 text-table text-ink-2 hover:bg-hover">
            <Bot size={16} strokeWidth={1.75} aria-hidden />
            AI Assistant
          </Link>
        ) : null}
        <SignOutForm>
          <button type="submit" data-testid="header-sign-out" className="flex h-10 w-full items-center gap-2 rounded-control px-3 text-left text-table text-bad hover:bg-bad-bg">
            <LogOut size={16} strokeWidth={1.75} aria-hidden />
            Sign out
          </button>
        </SignOutForm>
      </div>
    </details>
  );
}
