"use client";

import dynamic from "next/dynamic";
import { lazy, Suspense, useEffect, useState, type ComponentProps, type ComponentType, type ReactNode } from "react";
import type { UserSheet as UserSheetForm } from "./user-sheet";
import type { HolidayImport as HolidayImportForm } from "./holiday-import";

/**
 * The largest forms of Settings. All sections share one route, so without this every
 * section would load them; now only the screen that shows it does (speed budget, D-0170).
 */
export const RoleEditor = dynamic(() => import("./role-editor").then((m) => m.RoleEditor));

/** Its button works as soon as the page does: a press while the form is still on its way opens it when it is there. */
function onPress<P extends object>(load: () => Promise<ComponentType<P & { startOpen?: boolean }>>, button: (p: P) => { className?: string; label: ReactNode }) {
  const Form = lazy(() => load().then((c) => ({ default: c })));
  return function OnPress(p: P) {
    const [wanted, setWanted] = useState(false);
    useEffect(() => { void load().catch(() => undefined); }, []);
    const b = button(p);
    const early = <button type="button" className={b.className} aria-busy={wanted || undefined} onClick={() => setWanted(true)}>{b.label}</button>;
    return wanted ? <Suspense fallback={early}><Form {...p} startOpen /></Suspense> : early;
  };
}

export const UserSheet = onPress<Omit<ComponentProps<typeof UserSheetForm>, "startOpen">>(() => import("./user-sheet").then((m) => m.UserSheet), (p) => ({ className: p.triggerClass, label: p.triggerLabel }));
export const HolidayImport = onPress<Omit<ComponentProps<typeof HolidayImportForm>, "startOpen">>(() => import("./holiday-import").then((m) => m.HolidayImport), () => ({ className: "qd-btn qd-btn--secondary", label: "Upload a list" }));
