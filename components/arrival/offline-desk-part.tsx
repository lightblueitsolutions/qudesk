"use client";

import dynamic from "next/dynamic";

/** Every counter shares one route: only the front desk loads what it needs to work without internet (D-0170). */
export const OfflineDesk = dynamic(() => import("./offline-desk").then((m) => m.OfflineDesk));
