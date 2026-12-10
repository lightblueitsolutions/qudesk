/**
 * Settings sub-navigation (ux-spec §10.15; grouped in the settings revamp, D-0130). Sections
 * sit under a few headings so the menu reads as a map, not a list of fifteen rows; each is
 * shown only to users holding one of its permissions.
 */
import type { T } from "@/lib/labels/format";

export type SettingsGroup = "organisation" | "subscription" | "audit" | "masters" | "more";

/** The group order of LBIT v4.1 §8: Organisation, Subscription, Audit trail, Master settings, then the rest. */
export const SETTINGS_GROUPS: readonly SettingsGroup[] = ["organisation", "subscription", "audit", "masters", "more"];

export interface SettingsSection {
  id: string;
  label: string;
  group: SettingsGroup;
  organisationLevel: boolean;
  permission: string | string[];
}

/** Old section ids that moved in the revamp; their links keep working. */
export const MOVED_SECTIONS: Record<string, string> = { staff: "users", location: "locations" };

export function settingsGroupTitle(t: T, g: SettingsGroup): string {
  switch (g) {
    case "organisation": return t.word("organisation");
    case "subscription": return "Subscription";
    case "audit": return "Audit trail";
    case "masters": return "Master settings";
    case "more": return "Rules and messages";
  }
}

/**
 * Settings sections in the LBIT v4.1 §8 layout (D-0146): the organisation and its words;
 * the subscription; the audit trail; the masters (lists other records refer to); then the
 * behaviour, messaging and privacy settings that are not lists.
 */
export function settingsSections(t: T): SettingsSection[] {
  return [
    { id: "organisation", label: t("{Organisation} profile"), group: "organisation", organisationLevel: true, permission: ["settings.view", "settings.manage"] },
    { id: "words", label: "Words", group: "organisation", organisationLevel: true, permission: ["labels.manage"] },
    { id: "subscription", label: "Plan and usage", group: "subscription", organisationLevel: true, permission: ["settings.view", "settings.manage"] },
    { id: "audit", label: "Audit trail", group: "audit", organisationLevel: true, permission: ["audit.view"] },
    { id: "roles", label: "Role master", group: "masters", organisationLevel: true, permission: ["roles.view", "roles.manage"] },
    { id: "users", label: t("{User} master"), group: "masters", organisationLevel: false, permission: ["users.view"] },
    { id: "locations", label: t("{Location} master"), group: "masters", organisationLevel: true, permission: ["settings.view", "settings.manage", "locations.manage", "settings.location_regional.manage", "templates.manage"] },
    { id: "halls", label: t("{Hall_plural}"), group: "masters", organisationLevel: false, permission: ["halls.manage"] },
    { id: "counters", label: t("{Counter_plural}"), group: "masters", organisationLevel: false, permission: ["counters.manage"] },
    { id: "pipelines", label: t("{Counter_type.pipeline_plural}"), group: "masters", organisationLevel: false, permission: ["pipelines.manage"] },
    { id: "displays", label: t("{Counter_type.display_plural}"), group: "masters", organisationLevel: false, permission: ["displays.manage"] },
    { id: "providers", label: t("{Provider_plural}"), group: "masters", organisationLevel: false, permission: ["providers.manage"] },
    { id: "shifts", label: t("{Shift_plural}"), group: "masters", organisationLevel: false, permission: ["shifts.view", "shifts.manage"] },
    { id: "tags", label: t("{Tag_plural}"), group: "masters", organisationLevel: true, permission: ["tags.manage"] },
    { id: "booking-links", label: t("{Booking} links"), group: "masters", organisationLevel: true, permission: ["booking_links.manage"] },
    { id: "rules", label: "Day rules", group: "more", organisationLevel: false, permission: ["settings.view", "settings.manage", "locations.manage", "settings.location_regional.manage"] },
    { id: "messaging", label: "Messaging", group: "more", organisationLevel: true, permission: ["messaging.manage", "templates.manage"] },
    { id: "privacy", label: "Privacy", group: "more", organisationLevel: true, permission: ["privacy.manage"] },
  ];
}

export function canSee(section: SettingsSection, can: (p: string) => boolean): boolean {
  const list = Array.isArray(section.permission) ? section.permission : [section.permission];
  return list.some(can);
}
