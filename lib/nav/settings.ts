/**
 * Settings sub-navigation (ux-spec §10.15; grouped in the settings revamp, D-0130). Sections
 * sit under a few headings so the menu reads as a map, not a list of fifteen rows; each is
 * shown only to users holding one of its permissions.
 */
import type { T } from "@/lib/labels/format";

export type SettingsGroup = "organisation" | "location" | "people" | "visitors" | "records";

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
    case "organisation": return "General";
    case "location": return t("{Location} setup");
    case "people": return "People";
    case "visitors": return t("{Person_plural} and messages");
    case "records": return "Records";
  }
}

export function settingsSections(t: T): SettingsSection[] {
  return [
    { id: "organisation", label: t.word("organisation"), group: "organisation", organisationLevel: true, permission: ["settings.view", "settings.manage"] },
    { id: "locations", label: t("{Location_plural}"), group: "organisation", organisationLevel: true, permission: ["settings.view", "settings.manage", "locations.manage", "settings.location_regional.manage", "templates.manage"] },
    { id: "rules", label: "Day rules", group: "organisation", organisationLevel: false, permission: ["settings.view", "settings.manage", "locations.manage", "settings.location_regional.manage"] },
    { id: "words", label: "Words", group: "organisation", organisationLevel: true, permission: ["labels.manage"] },
    { id: "halls", label: t("{Hall_plural}"), group: "location", organisationLevel: false, permission: ["halls.manage"] },
    { id: "counters", label: t("{Counter_plural}"), group: "location", organisationLevel: false, permission: ["counters.manage"] },
    { id: "pipelines", label: t("{Counter_type.pipeline_plural}"), group: "location", organisationLevel: false, permission: ["pipelines.manage"] },
    { id: "displays", label: t("{Counter_type.display_plural}"), group: "location", organisationLevel: false, permission: ["displays.manage"] },
    { id: "users", label: t("{User_plural}"), group: "people", organisationLevel: false, permission: ["users.view"] },
    { id: "roles", label: "Roles", group: "people", organisationLevel: true, permission: ["roles.view", "roles.manage"] },
    { id: "providers", label: t("{Provider_plural}"), group: "people", organisationLevel: false, permission: ["providers.manage"] },
    { id: "shifts", label: t("{Shift_plural}"), group: "people", organisationLevel: false, permission: ["shifts.view", "shifts.manage"] },
    { id: "booking-links", label: t("{Booking} links"), group: "visitors", organisationLevel: true, permission: ["booking_links.manage"] },
    { id: "messaging", label: "Messaging", group: "visitors", organisationLevel: true, permission: ["messaging.manage", "templates.manage"] },
    { id: "tags", label: t("{Tag_plural}"), group: "visitors", organisationLevel: true, permission: ["tags.manage"] },
    { id: "privacy", label: "Privacy", group: "records", organisationLevel: true, permission: ["privacy.manage"] },
    { id: "audit", label: "Audit log", group: "records", organisationLevel: true, permission: ["audit.view"] },
  ];
}

export function canSee(section: SettingsSection, can: (p: string) => boolean): boolean {
  const list = Array.isArray(section.permission) ? section.permission : [section.permission];
  return list.some(can);
}
