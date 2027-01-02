import type { ReactNode } from "react";

/**
 * The fields of a pop-up while its request is under way, and after the line was lost: what was sent may have
 * arrived, so the next press repeats it as it was. Whoever wants something else closes the pop-up first.
 */
export function Held({ on, children }: { on: boolean; children: ReactNode }) {
  return <fieldset disabled={on} className="contents">{children}</fieldset>;
}
