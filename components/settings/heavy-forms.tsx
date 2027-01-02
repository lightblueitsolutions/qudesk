"use client";

import dynamic from "next/dynamic";

/**
 * The two largest forms of Settings. All sections share one route, so without this every
 * section would load them; now only Users and Roles do (speed budget, D-0170).
 */
export const UserSheet = dynamic(() => import("./user-sheet").then((m) => m.UserSheet));
export const RoleEditor = dynamic(() => import("./role-editor").then((m) => m.RoleEditor));
