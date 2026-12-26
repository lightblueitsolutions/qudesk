"use client";

import dynamic from "next/dynamic";
import { lazy, Suspense, useEffect, useState, type ComponentProps } from "react";

/**
 * The two largest forms of Settings. All sections share one route, so without this every
 * section would load them; now only Users and Roles do (speed budget, D-0170).
 */
export const RoleEditor = dynamic(() => import("./role-editor").then((m) => m.RoleEditor));

const load = () => import("./user-sheet");
const Sheet = lazy(() => load().then((m) => ({ default: m.UserSheet })));

/** Its button works as soon as the page does: a press while the form is still on its way opens it when it is there. */
export function UserSheet(p: Omit<ComponentProps<typeof Sheet>, "startOpen">) {
  const [wanted, setWanted] = useState(false);
  useEffect(() => { void load().catch(() => undefined); }, []);
  const button = <button type="button" className={p.triggerClass} aria-busy={wanted || undefined} onClick={() => setWanted(true)}>{p.triggerLabel}</button>;
  return wanted ? <Suspense fallback={button}><Sheet {...p} startOpen /></Suspense> : button;
}
