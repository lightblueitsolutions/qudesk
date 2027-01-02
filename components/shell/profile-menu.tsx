import { Bot, LifeBuoy, LogOut, UserRound } from "lucide-react";
import Link from "next/link";
import { Avatar } from "@/components/people/avatar";
import { SignOutForm } from "@/components/offline/sign-out-form";
import type { ShellUser, Theme } from "@/lib/context/types";
import { formatText, type Labels } from "@/lib/labels/format";
import { RefreshButton } from "./refresh-button";
import { ThemeToggle } from "./theme-toggle";

/**
 * Profile menu in the top bar (v6.1 §9.2, D-0208): the signed-in user's display name (§7.4) and role, a link to My profile, AI Assistant when the user may connect one (§22.6), and Sign out. Shown at every width, so a phone always
 * has Sign out one tap from any page.
 */
export function ProfileMenu({ user, labels, theme }: { user: ShellUser; labels: Labels; theme: Theme }) {
  const role = formatText(user.roleName, labels);
  return (
    <details className="relative" data-testid="profile-menu">
      <summary
        className="flex size-11 cursor-pointer list-none items-center justify-center rounded-full hover:bg-hover tablet:size-9"
        title={user.displayName}
      >
        <span className="sr-only">{`Profile: ${user.displayName}`}</span>
        <Avatar url={user.avatarUrl} name={user.fullName} className="size-8 text-caption" />
      </summary>
      <div className="absolute right-0 z-[var(--z-tooltip)] mt-1 w-64 rounded-row border border-line bg-raised p-1 shadow-menu">
        <div className="px-2.5 py-2">
          <p className="truncate text-body font-semibold text-ink" data-testid="profile-menu-name">{user.displayName}</p>
          <p className="truncate text-caption text-ink-3" data-testid="profile-menu-role">{role}</p>
        </div>
        <div className="my-1 border-t border-line" />
        <Link href="/profile" className="qd-menu__item">
          <UserRound size={16} aria-hidden />
          My profile
        </Link>
        <Link href="/profile#help" className="qd-menu__item">
          <LifeBuoy size={16} aria-hidden />
          Help
        </Link>
        {user.aiAssistant ? (
          <Link href="/profile/ai-assistant" data-testid="profile-menu-ai" className="qd-menu__item">
            <Bot size={16} aria-hidden />
            AI Assistant
          </Link>
        ) : null}
        <ThemeToggle initial={theme} />
        {/* On a phone the top bar has no room for it. */}
        <div className="tablet:hidden"><RefreshButton row /></div>
        <SignOutForm>
          <button type="submit" data-testid="header-sign-out" className="qd-menu__item qd-menu__item--bad">
            <LogOut size={16} aria-hidden />
            Sign out
          </button>
        </SignOutForm>
      </div>
    </details>
  );
}
