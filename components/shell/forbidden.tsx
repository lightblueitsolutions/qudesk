import Link from "next/link";
import type { ShellContext } from "@/lib/context/types";
import { Panel } from "@/components/ui/panel";

/** 403 panel inside the shell (ux-spec §5.3). Never a blank screen. */
export function Forbidden({ ctx, permissionLabel }: { ctx: ShellContext; permissionLabel?: string }) {
  void ctx;
  return (
    <Panel title="You don't have access to this page">
      <p className="text-body text-ink-2">{permissionLabel ? `Your role does not include ${permissionLabel}.` : "Your role does not include this page."}</p>
      <Link href="/" className="qd-btn qd-btn--secondary mt-4">Go to my start page</Link>
    </Panel>
  );
}
