"use client";

import { useLive } from "@/components/calling/use-live";

/**
 * Keeps the whole shell (sidebar name, header, menus, buttons) in step with settings:
 * the organisation's `settings.changed` broadcast re-reads the page and its layouts, so a
 * change saved on one screen shows on every open screen of that organisation at once.
 */
export function SettingsLive({ entityId }: { entityId: string }) {
  useLive([`entity:${entityId}`], { safetyMs: 0 });
  return null;
}
