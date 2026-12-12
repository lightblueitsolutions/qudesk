/**
 * Settings navigation (LBIT v6 §8, D-0155), built from lib/settings/screens.ts: three headings
 * (Master Settings, Rule Settings, Audit Trail), groups with an icon inside each, and a screen
 * shown only to users holding its View key. Labels are fixed English (v6 §8.2).
 */
import type { T } from "@/lib/labels/format";
import { MOVED_SCREENS, SCREEN_GROUPS, SETTINGS_HEADS, SETTINGS_SCREENS, openKeys, type GroupIcon, type ScreenIcon, type SettingsHead } from "@/lib/settings/screens";

export interface SettingsSection {
  id: string;
  label: string;
  /** The group id (lib/settings/screens.ts SCREEN_GROUPS). */
  group: string;
  organisationLevel: boolean;
  icon: ScreenIcon;
  description: string;
  /** Any one of these opens the screen. */
  permission: string[];
}

export interface SettingsMenuGroup { id: string; head: SettingsHead; name: string; icon: GroupIcon }

/** Old section ids that moved; their links keep working. */
export const MOVED_SECTIONS: Readonly<Record<string, string>> = MOVED_SCREENS;

/** Every Settings screen in menu order. `t` resolves placeholders in descriptions only. */
export function settingsSections(t: T): SettingsSection[] {
  return SETTINGS_SCREENS.map((s) => ({
    id: s.id, label: s.name, group: s.group, organisationLevel: s.organisationLevel, icon: s.icon, description: t(s.description),
    permission: openKeys(s),
  }));
}

export const SETTINGS_MENU_GROUPS: readonly SettingsMenuGroup[] = SCREEN_GROUPS;
export const SETTINGS_MENU_HEADS = SETTINGS_HEADS;

export function canSee(section: SettingsSection, can: (p: string) => boolean): boolean {
  return section.permission.some(can);
}
