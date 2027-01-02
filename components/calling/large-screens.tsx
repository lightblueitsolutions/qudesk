"use client";

import dynamic from "next/dynamic";

/**
 * Every counter shares one route, so without this each counter would load the screens of all the others. These three load
 * only where they are shown; the front desk and the {provider}'s own screen, which most people open, come with the page (D-0170).
 */
export const HallDesk = dynamic(() => import("./hall-desk").then((m) => m.HallDesk));
export const PipelineScreen = dynamic(() => import("@/components/onward/pipeline-screen").then((m) => m.PipelineScreen));
export const TouchpointScreen = dynamic(() => import("@/components/onward/touchpoint-screen").then((m) => m.TouchpointScreen));
