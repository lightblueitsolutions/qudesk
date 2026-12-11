import Link from "next/link";
import type { ShellContext } from "@/lib/context/types";
import { createT, formatText } from "@/lib/labels/format";
import { ruleSettings } from "@/lib/settings/rules";
import { settingOptionLabels } from "@/lib/settings/option-labels";
import { storedSettings } from "@/lib/server/queries";
import { screenKey, type SettingsScreen } from "@/lib/settings/screens";
import { EmptyNote, SettingsCard, SettingsPage } from "./layout";
import { SettingRow } from "./setting-row";

/**
 * A Rule Settings screen (v6 §8, D-0156): the registry settings one screen owns, found by the
 * screen's `.manage` key (each rule setting's permission names its screen). Values sit in
 * sectioned cards, one per topic. Where a setting can differ per {location}, a switch picks
 * the level: the {organisation}'s values, or this {location}'s own, which win where set.
 */
export async function RulesSection({ ctx, screen, scope }: { ctx: ShellContext; screen: SettingsScreen; scope: "organisation" | "location" }) {
  const t = createT(ctx.labels);
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const stored = await storedSettings();
  const owned = ruleSettings().filter((s) => s.permission === screenKey(screen, "manage"));
  const hasLocationLevel = owned.some((s) => s.levels.includes("location"));
  const loc = scope === "location" && hasLocationLevel ? ctx.currentLocation : null;
  const level = loc ? "location" : "organisation";
  const defs = owned.filter((s) => s.levels.includes(level));
  const groups = new Map<string, typeof defs>();
  for (const s of defs) groups.set(s.key.split(".")[0]!, [...(groups.get(s.key.split(".")[0]!) ?? []), s]);
  const valueOf = (key: string, lv: string, scopeId: string | null) => stored.find((v) => v.key === key && v.level === lv && (v.scope_id ?? null) === scopeId);
  const groupTitle = (g: string) => (GROUP_TITLES[g] ? t(GROUP_TITLES[g]) : g.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()));
  const tab = (x: "organisation" | "location", label: string) => (
    <Link href={`/settings/${screen.id}?scope=${x}`} aria-current={(loc ? "location" : "organisation") === x ? "page" : undefined}
      className={`inline-flex h-9 items-center rounded-control px-3 text-table ${(loc ? "location" : "organisation") === x ? "bg-surface font-semibold text-ink shadow-sm ring-1 ring-line" : "text-ink-2 hover:text-ink"}`}>
      {label}
    </Link>
  );

  return (
    <SettingsPage title={screen.name} description={t(screen.description)} scope="Every change is audited"
      actions={ctx.currentLocation && hasLocationLevel ? (
        <div className="inline-flex gap-1 rounded-panel bg-sunken p-1" role="group" aria-label="Level">
          {tab("organisation", t("Whole {organisation}"))}
          {tab("location", t("This {location}: {name}", { name: ctx.currentLocation.shortName }))}
        </div>
      ) : null}>
      {hasLocationLevel ? (
        <p className="text-small text-ink-3">
          {loc ? t("Values for {name}. Where it sets none, the {organisation}'s value applies; the source shows on each row.", { name: loc.name }) : t("{Organisation} values. Every {location} uses them unless it sets its own.")}
        </p>
      ) : null}
      {groups.size ? [...groups.entries()].map(([group, list]) => (
        <SettingsCard key={group} title={groupTitle(group)} flush>
          {list.map((s) => {
            const scopeId = loc ? loc.id : null;
            const own = valueOf(s.key, level, scopeId);
            const orgVal = loc ? valueOf(s.key, "organisation", null) : undefined;
            const value = own?.value ?? orgVal?.value ?? s.default;
            const source = own ? (loc ? t("This {location}") : t.word("organisation")) : orgVal ? t.word("organisation") : "Default";
            return (
              <SettingRow key={`${s.key}-${level}-${JSON.stringify(own?.value ?? null)}`} settingKey={s.key} title={formatText(s.title, ctx.labels)} type={s.type}
                level={level} scopeId={scopeId} value={value} stored={!!own} source={source} canEdit={can(s.permission)} optionLabels={settingOptionLabels(s.key, t)} />
            );
          })}
        </SettingsCard>
      )) : <SettingsCard><EmptyNote>Nothing to set at this level.</EmptyNote></SettingsCard>}
    </SettingsPage>
  );
}

/** Readable titles for the registry's key prefixes; tenant nouns go through the label helper. */
const GROUP_TITLES: Record<string, string> = {
  booking: "{Booking_plural}", booking_links: "{Booking} links", calls: "Calling", checkout: "{Checkout}", clock: "Clock",
  counters: "{Counter_plural}", display: "{Counter_type.display_plural}", guard: "Repeat {visit} warnings", halls: "{Hall_plural}",
  labels: "Words", languages: "Languages", location: "{Location}", messages: "Messages", notifications: "Notifications",
  occupancy: "Occupancy", organisation: "{Organisation}", pipeline: "{Counter_type.pipeline_plural}", print: "Printing",
  privacy: "Privacy", prompts: "Prompts", provider: "{Provider_plural}", queue: "{Queue}", regional: "Regional",
  shifts: "{Shift_plural}", tags: "{Tag_plural}", tokens: "{Token_plural}", touchpoint: "{Counter_type.touchpoint_plural}",
  user: "{User_plural}", users: "{User_plural}",
};
