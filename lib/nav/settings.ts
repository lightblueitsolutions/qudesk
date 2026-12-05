/**
 * Settings sub-navigation (ux-spec §10.15). Sections appear in the spec's fixed order;
 * each is shown only to users holding its permission. Sections arrive phase by phase,
 * so a section is listed here only once its screen exists.
 */
import type { T } from "@/lib/labels/format";

export interface SettingsSection {
  id: string;
  label: string;
  organisationLevel: boolean;
  permission: string | string[];
}

export function settingsSections(t: T): SettingsSection[] {
  return [
    { id: "location", label: t("{Location}"), organisationLevel: false, permission: ["settings.view", "settings.manage", "locations.manage", "settings.location_regional.manage"] },
    { id: "halls", label: t("{Hall_plural}"), organisationLevel: false, permission: ["halls.manage"] },
    { id: "counters", label: t("{Counter_plural}"), organisationLevel: false, permission: ["counters.manage"] },
    { id: "pipelines", label: t("{Counter_type.pipeline_plural}"), organisationLevel: false, permission: ["pipelines.manage"] },
    { id: "users", label: t("{User_plural}"), organisationLevel: false, permission: ["users.view"] },
    { id: "roles", label: "Roles", organisationLevel: true, permission: ["roles.view", "roles.manage"] },
    { id: "providers", label: t("{Provider_plural}"), organisationLevel: false, permission: ["providers.manage"] },
    { id: "shifts", label: t("{Shift_plural}"), organisationLevel: false, permission: ["shifts.view", "shifts.manage"] },
    { id: "displays", label: t("{Counter_type.display_plural}"), organisationLevel: false, permission: ["displays.manage"] },
    { id: "words", label: "Words", organisationLevel: true, permission: ["labels.manage"] },
    { id: "booking-links", label: t("{Booking} links"), organisationLevel: true, permission: ["booking_links.manage"] },
    { id: "messaging", label: "Messaging", organisationLevel: true, permission: ["messaging.manage", "templates.manage"] },
    { id: "tags", label: t("{Tag_plural}"), organisationLevel: true, permission: ["tags.manage"] },
    { id: "privacy", label: "Privacy", organisationLevel: true, permission: ["privacy.manage"] },
    { id: "audit", label: "Audit log", organisationLevel: true, permission: ["audit.view"] },
  ];
}

export function canSee(section: SettingsSection, can: (p: string) => boolean): boolean {
  const list = Array.isArray(section.permission) ? section.permission : [section.permission];
  return list.some(can);
}
