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
    { id: "staff", label: "Staff", organisationLevel: false, permission: ["users.view"] },
    { id: "roles", label: "Roles", organisationLevel: true, permission: ["roles.view", "roles.manage"] },
    { id: "words", label: "Words", organisationLevel: true, permission: ["labels.manage"] },
    { id: "audit", label: "Audit log", organisationLevel: true, permission: ["audit.view"] },
  ];
}

export function canSee(section: SettingsSection, can: (p: string) => boolean): boolean {
  const list = Array.isArray(section.permission) ? section.permission : [section.permission];
  return list.some(can);
}
