import type { ShellContext } from "@/lib/context/types";
import { createT, formatText } from "@/lib/labels/format";
import { SETTINGS } from "@/lib/settings/registry";
import { getOrganisation, listLocations, storedSettings } from "@/lib/server/queries";
import { Table, Td } from "@/components/ui/panel";
import { OptionalCard, Primary, SettingsCard, SettingsPage } from "./layout";
import { AddLocation } from "./add-location";
import { LocationForm } from "./location-form";
import { LocationLogo } from "./location-logo";
import { logoUrl } from "@/lib/tv/brand";
import { OrganisationForm } from "./organisation-form";
import { SettingRow } from "./setting-row";
import { PrintingForm } from "./printing-form";
import { tokenFieldsOf } from "@/lib/print/token-fields";

// Values stored on the organisation and location records (forms above) are not repeated
// as generic controls; record-backed registry rows carry storedOn (D-0027).

/** Settings, {location} (ux-spec §10.15): organisation, this location, all locations, and the generated settings form. */
export async function LocationSection({ ctx }: { ctx: ShellContext }) {
  const t = createT(ctx.labels);
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const [org, locations, stored] = await Promise.all([getOrganisation(), listLocations(), storedSettings()]);
  const loc = ctx.currentLocation ? locations.find((l) => l.id === ctx.currentLocation!.id) : undefined;
  const idLabel = t("{Location} ID");

  // Messages and the one-time code live on the Messaging page.
  const forms = SETTINGS.filter((s) => !s.fixed && !s.storedOn && !s.key.startsWith("messages.") && s.key !== "booking_links.require_code" && !PRINTING_CARD.has(s.key)
    && (s.levels.includes("organisation") || s.levels.includes("location")));
  const groups = new Map<string, typeof forms>();
  for (const s of forms) groups.set(s.key.split(".")[0]!, [...(groups.get(s.key.split(".")[0]!) ?? []), s]);
  const valueOf = (key: string, level: string, scope: string | null) => stored.find((v) => v.key === key && v.level === level && (v.scope_id ?? null) === scope);

  const effective = (key: string): unknown => {
    const def = SETTINGS.find((s) => s.key === key);
    return (loc ? valueOf(key, "location", loc.id)?.value : undefined) ?? valueOf(key, "organisation", null)?.value ?? def?.default;
  };

  const groupTitle = (g: string) => (GROUP_TITLES[g] ? t(GROUP_TITLES[g]) : g.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()));

  return (
    <SettingsPage title={t("{Location}")}
      description={t("Your {organisation}'s identity, this {location}'s details and logo, and the rules every screen follows.")}
      scope="Every change is audited">
      {org && can("settings.manage") ? (
        <SettingsCard title={t.word("organisation")} description={t("Identity and regional defaults for every {location}")}>
          <OrganisationForm labels={ctx.labels} org={org} hasLocations={locations.length > 0} canEdit={can("settings.manage")} />
        </SettingsCard>
      ) : null}

      {loc ? (
        <SettingsCard title={t("This {location}: {name}", { name: loc.name })} description="Name, address and the hour the day starts">
          <LocationForm labels={ctx.labels} loc={loc} canDetails={can("locations.manage")} canRegional={can("settings.location_regional.manage")} idLabel={idLabel} countryCode={ctx.organisation.countryCode} />
        </SettingsCard>
      ) : null}

      {org && can("settings.manage") ? (
        <SettingsCard title={t("{Organisation} logo")} description={t("Optional. Can print at the top of {token_plural} at any {location}")}>
          <LocationLogo locationId={null} url={logoUrl(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", org.logo_path)} canEdit={can("settings.manage")}
            hint="PNG, JPEG or WebP up to 500 KB. A simple dark logo on white prints best on thermal paper." savedText="Saved." removedText="Removed." />
        </SettingsCard>
      ) : null}

      {loc ? (
        <SettingsCard title="Logo" description={t("Shown on this {location}'s {counter_type.display_plural}, and can print at the top of its {token_plural}")}>
          <LocationLogo locationId={loc.id} url={logoUrl(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", loc.logo_path)} canEdit={can("locations.manage")}
            hint={t("Each {location} can have its own logo. PNG, JPEG or WebP up to 500 KB; a wide logo on a transparent background reads best.")} />
        </SettingsCard>
      ) : null}

      {loc ? (
        <SettingsCard title="Printing" description={t("What the 80 mm {token} shows: the top of the receipt, the lines, your own text and a QR code at the bottom")}>
          <PrintingForm labels={ctx.labels} locationId={loc.id} canEdit={can("templates.manage")}
            fields={tokenFieldsOf(effective("print.token_template"))} showsWait={effective("print.token_shows_wait") !== false}
            qrEnabled={effective("print.qr_enabled") === true} qrDestination={String(effective("print.qr_destination") ?? "")} />
        </SettingsCard>
      ) : null}

      <SettingsCard
        title={t("All {location_plural}")}
        description={`${locations.length} ${t.word("location", locations.length !== 1)}`}
        actions={ctx.user.isSuperAdmin ? <AddLocation labels={ctx.labels} label={t("Add {location}")} idLabel={idLabel} countryDefault={ctx.organisation.country} /> : null}
        flush
      >
        <Table head={["Name", "Time zone", "Day starts"]}>
          {locations.map((l) => (
            <tr key={l.id}>
              <Td><Primary sub={<span className="figures">{idLabel} {l.location_code}</span>}>{l.name}</Primary></Td>
              <Td className="text-ink-2">{l.time_zone ?? `${org?.default_time_zone ?? ""} (${t.word("organisation").toLowerCase()})`}</Td>
              <Td mono>{String(l.day_start_hour).padStart(2, "0")}:00</Td>
            </tr>
          ))}
        </Table>
      </SettingsCard>

      <div className="mt-2">
        <h3 className="text-h3 font-semibold text-ink">How the day runs</h3>
        <p className="text-caption text-ink-3">{loc ? t("Values for {name}; {organisation} values apply where none is set. Open a group to change it.", { name: loc.name }) : t("{Organisation} values. Open a group to change it.")}</p>
      </div>
      {[...groups.entries()].map(([group, defs]) => (
        <OptionalCard key={group} title={groupTitle(group)} badge={`${defs.length} ${defs.length === 1 ? "setting" : "settings"}`}
          description={defs.slice(0, 3).map((s) => formatText(s.title, ctx.labels)).join(" · ") + (defs.length > 3 ? " · …" : "")} flush>
          {defs.map((s) => {
            const level = loc && s.levels.includes("location") ? "location" : "organisation";
            if (level === "organisation" && !s.levels.includes("organisation")) return null;
            const scope = level === "location" ? loc!.id : null;
            const own = valueOf(s.key, level, scope);
            const orgVal = level === "location" ? valueOf(s.key, "organisation", null) : undefined;
            const value = own?.value ?? orgVal?.value ?? s.default;
            const source = own ? (level === "location" ? t("This {location}") : t.word("organisation")) : orgVal ? t.word("organisation") : "Default";
            return (
              <SettingRow
                key={`${s.key}-${level}-${JSON.stringify(own?.value ?? null)}`}
                settingKey={s.key}
                title={formatText(s.title, ctx.labels)}
                type={s.type}
                level={level}
                scopeId={scope}
                value={value}
                stored={!!own}
                source={source}
                canEdit={can(s.permission)}
              />
            );
          })}
        </OptionalCard>
      ))}
    </SettingsPage>
  );
}

/** Settings edited on the Printing card instead of as generic rows. */
const PRINTING_CARD = new Set(["print.token_template", "print.token_shows_wait", "print.qr_enabled", "print.qr_destination"]);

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
