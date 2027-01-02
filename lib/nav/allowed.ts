import { redirect } from "next/navigation";
import type { ShellContext } from "@/lib/context/types";

/**
 * A page this person may not open (v8.1 §8.4, D-0470): they go to their start page, never to a "no access" page. The start
 * page works it out from their rights (app/page.tsx). Without any location there is no such page: a Super Admin adds one, others see their profile.
 */
export function toAllowedPage(ctx: Pick<ShellContext, "currentLocation" | "user">): never {
  redirect(ctx.currentLocation ? "/" : ctx.user.isSuperAdmin ? "/settings/locations" : "/profile");
}
