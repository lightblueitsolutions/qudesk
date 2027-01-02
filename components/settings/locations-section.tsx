import Link from "next/link";
import { ArrowLeft, ChevronRight, Lock, MapPin, Phone } from "lucide-react";
import { phoneCodeOf, type ShellContext } from "@/lib/context/types";
import { createT } from "@/lib/labels/format";
import { getOrganisation, linkedPeople, listLocations, listUserNames, storedSettings, type LocationRow } from "@/lib/admin/data";
import { subdivisionName } from "@/lib/regions/subdivisions";
import { listCounters } from "@/lib/setup/data";
import { logoUrl } from "@/lib/tv/brand";
import { tokenFieldsOf, type HeadData } from "@/lib/print/token-fields";
import { SETTINGS } from "@/lib/settings/registry";
import { Badge, Table, Td } from "@/components/ui/panel";
import { phoneText } from "@/lib/print/phone-text";
import { AddLocation } from "./add-location";
import { EmptyNote, Primary, RowActions, SettingsCard, SettingsPage } from "./layout";
import { LocationForm, type OrgRegional } from "./location-form";
import { LocationLogo } from "./location-logo";
import { PrintingForm } from "./printing-form";
import { InactiveLocations, LocationMarkInactive } from "./location-inactive";
import { rpc } from "@/lib/server/rpc";
import { formatDateOf } from "@/lib/time/clock";

export const LOCATION_TABS = ["details", "address", "printing", "regional"] as const;
export type LocationTab = (typeof LOCATION_TABS)[number];

/**
 * Settings, {Location_plural} (revamp D-0130): the {location} master. Without an id it lists
 * every {location} the user can see; with one it opens that {location} on four tabs: Details,
 * Address, Printing (with a live {token} preview) and Regional.
 */
export async function LocationsSection({ ctx, id, tab, q }: { ctx: ShellContext; id: string; tab: string; q: string }) {
  const t = createT(ctx.labels);
  const canDelete = ctx.user.isSuperAdmin || ctx.permissions.has("locations.delete");
  const [org, locations, users, inactive] = await Promise.all([getOrganisation(), listLocations(), listUserNames(),
    canDelete && !id ? rpc<{ id: string; name: string; inactive_at: string }[]>("list_inactive_locations", {}) : null]);
  if (!org) return null;
  // Only the regional defaults go to the browser forms.
  const regional = {
    default_country: org.default_country, default_country_code: org.default_country_code, default_time_zone: org.default_time_zone,
    default_time_format: org.default_time_format, default_date_format: org.default_date_format, default_region: org.default_region, default_currency: org.default_currency,
  };
  const idLabel = t("{Location} ID");
  const open = id ? locations.find((l) => l.id === id) : undefined;
  if (open) {
    // The head keeps their name and place when the list no longer shows them (D-0292).
    const headId = open.head_user_id;
    const people = headId && !users.some((u) => u.id === headId)
      ? [{ id: headId, full_name: (await linkedPeople()).find((x) => x.id === headId)?.name ?? t("Someone you cannot see") }, ...users]
      : users;
    return <LocationPage ctx={ctx} loc={open} org={org} regional={regional} users={people} tab={(LOCATION_TABS as readonly string[]).includes(tab) ? (tab as LocationTab) : "details"} idLabel={idLabel} />;
  }

  const needle = q.trim().toLowerCase();
  const rows = needle
    ? locations.filter((l) => [l.name, l.short_name, l.local_name, l.location_code, l.city, subdivisionName(l.region)].some((v) => (v ?? "").toLowerCase().includes(needle)))
    : locations;
  const zoneOf = (l: LocationRow) => l.time_zone ?? org.default_time_zone ?? "";
  const place = (l: LocationRow) => [l.city, subdivisionName(l.region)].filter(Boolean).join(", ");

  return (
    <SettingsPage
      title={t("{Location_plural}")}
      description={t("Every {location}: its names, ID, address, what its {token_plural} print and its regional settings. Open one to change it.")}
      scope="Every change is audited"
      actions={ctx.user.isSuperAdmin ? <AddLocation labels={ctx.labels} label={t("Add {location}")} idLabel={idLabel} org={regional} users={users} /> : null}
    >
      <SettingsCard flush>
        <form className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3" role="search">
          <div className="min-w-48 flex-1 tablet:max-w-80">
            <input name="q" defaultValue={q} placeholder="Search by name, ID or city" className="qd-input" aria-label="Search" />
          </div>
          <button className="qd-btn qd-btn--secondary" type="submit">Search</button>
          <span className="ml-auto text-small text-ink-3">{rows.length} of {locations.length} {t.word("location", locations.length !== 1).toLowerCase()}</span>
        </form>
        {rows.length ? (
          <Table head={["ID", "Name", "Address", "Phone", "Time zone and day start", ""]}>
            {rows.map((l) => {
              const href = `/settings/locations?id=${l.id}`;
              return (
                <tr key={l.id} className="hover:bg-hover">
                  <Td mono><span className="inline-flex h-6 items-center rounded-control bg-sunken px-2 font-semibold text-ink">{l.location_code}</span></Td>
                  <Td className="min-w-56">
                    <Link href={href} className="block">
                      <Primary sub={l.short_name || l.local_name ? <span className="flex flex-col">{l.short_name ? <span>Short name: {l.short_name}</span> : null}{l.local_name ? <span lang="ml">{l.local_name}</span> : null}</span> : undefined}>
                        <span className="inline-flex items-center gap-2">{l.name}{ctx.currentLocation?.id === l.id ? <Badge tone="info">You are here</Badge> : null}</span>
                      </Primary>
                    </Link>
                  </Td>
                  <Td className="text-ink-2">{place(l) || <Link href={`${href}&tab=address`} className="text-ink underline" aria-label={`Complete this: the address of ${l.name}`}>Complete this</Link>}</Td>
                  <Td nowrap className="figures text-ink-2">{l.phone ? phoneText(l.phone) : <span className="text-ink-3">Not set</span>}</Td>
                  <Td nowrap className="text-ink-2">
                    <Primary sub={<>Day starts <span className="figures">{String(l.day_start_hour).padStart(2, "0")}:00</span></>}>
                      <span className="font-normal">{zoneOf(l)}{l.time_zone ? null : <span className="text-ink-3"> · default</span>}</span>
                    </Primary>
                  </Td>
                  <Td><RowActions><Link href={href} className="qd-btn qd-btn--ghost qd-btn--sm gap-1">Open<ChevronRight size={14} aria-hidden /></Link></RowActions></Td>
                </tr>
              );
            })}
          </Table>
        ) : <EmptyNote>{locations.length ? "No one matches." : t("No {location_plural} yet.")}</EmptyNote>}
        {inactive?.ok ? (() => {
          return <InactiveLocations rows={inactive.data.map((r) => ({ id: r.id, name: r.name, when: formatDateOf(r.inactive_at, ctx.clock) }))} />;
        })() : null}
      </SettingsCard>
    </SettingsPage>
  );
}

async function LocationPage({ ctx, loc, org, regional, users, tab, idLabel }: {
  ctx: ShellContext; loc: LocationRow; org: NonNullable<Awaited<ReturnType<typeof getOrganisation>>>; regional: OrgRegional; users: { id: string; full_name: string }[]; tab: LocationTab; idLabel: string;
}) {
  const t = createT(ctx.labels);
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const logo = logoUrl(base, loc.logo_path);
  const tabs: [LocationTab, string][] = [["details", "Details"], ["address", "Address"], ["printing", "Printing"], ["regional", "Regional"]];
  const href = (x: LocationTab) => `/settings/locations?id=${loc.id}${x === "details" ? "" : `&tab=${x}`}`;
  const place = [loc.city, subdivisionName(loc.region)].filter(Boolean).join(", ");

  let body: React.ReactNode;
  if (tab === "printing") {
    const [stored, counters] = await Promise.all([storedSettings(), listCounters(loc.id)]);
    const effective = (key: string): unknown => {
      const own = stored.find((v) => v.key === key && v.level === "location" && v.scope_id === loc.id);
      const orgVal = stored.find((v) => v.key === key && v.level === "organisation");
      return own?.value ?? orgVal?.value ?? SETTINGS.find((s) => s.key === key)?.default;
    };
    const head: HeadData = {
      organisation_name: org.name, organisation_logo: org.logo_path, location_logo: loc.logo_path, location_name: loc.name, local_name: loc.local_name,
      address_line1: loc.address_line1, address_line2: loc.address_line2, city: loc.city, region: subdivisionName(loc.region), postal_code: loc.postal_code,
      country: loc.address_country, phone: loc.phone,
    };
    const service = counters.find((c) => c.type === "service");
    body = (
      <PrintingForm labels={ctx.labels} locationId={loc.id} canEdit={can("templates.manage")} head={head}
        sample={{ provider: "Arjun Menon", counter: service?.name ?? "Desk 1", hall: t("{Hall}") }}
        fields={tokenFieldsOf(effective("print.token_template"))} showsWait={effective("print.token_shows_wait") !== false}
        qrEnabled={effective("print.qr_enabled") === true} qrDestination={String(effective("print.qr_destination") ?? "")} />
    );
  } else {
    body = (
      <div className="flex flex-col gap-4">
        <LocationForm key={tab} part={tab} labels={ctx.labels} loc={loc} canDetails={can("locations.manage")} canRegional={can("settings.location_regional.manage")}
          idLabel={idLabel} countryCode={phoneCodeOf(ctx)} org={regional} users={users} />
        {tab === "details" ? (
          <SettingsCard title="Logo" description={t("Shown on this {location}'s {counter_type.display_plural}, and can print at the top of its {token_plural}")}>
            <LocationLogo locationId={loc.id} url={logo} canEdit={can("locations.manage")}
              hint={t("Each {location} can have its own logo. PNG, JPEG or WebP up to 500 KB; a wide logo on a transparent background reads best.")} />
          </SettingsCard>
        ) : null}
        {tab === "details" && can("locations.delete") ? (
          <SettingsCard title="Mark inactive" description={t("For a {location} that has closed. Its records stay.")}>
            <LocationMarkInactive id={loc.id} text={{
              title: "Mark inactive",
              intro: t("An inactive {location} leaves every list, every {user}'s {location_plural} and every screen. Its {counter_type.display_plural} are unpaired and its {booking} links switched off. You can reactivate it from the list of {location_plural}."),
              records: t("In use on {n} {visit_plural} and {booking_plural}."),
              openVisits: t("{n} open {visit_plural} here. Check them out first."),
              upcoming: t("{n} upcoming {booking_plural} here. Cancel or move them first."),
              onlyUsers: t("{n} {user_plural} work only here. They will see no {location} until you give them another."),
              done: t("Marked inactive. Open All {location_plural} to reactivate it."),
            }} />
          </SettingsCard>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Link href="/settings/locations" className="inline-flex w-fit items-center gap-1.5 text-small text-ink-3 hover:text-ink">
        <ArrowLeft size={14} aria-hidden />{t("All {location_plural}")}
      </Link>
      <header className="flex flex-wrap items-center gap-4 rounded-panel border border-line bg-surface p-4">
        <div className="flex h-14 w-20 shrink-0 items-center justify-center overflow-hidden rounded-control border border-line bg-sunken">
          {logo
            // eslint-disable-next-line @next/next/no-img-element -- public logo from Storage, shown as uploaded
            ? <img src={logo} alt="" className="max-h-full max-w-full object-contain p-1" />
            : <MapPin size={20} aria-hidden className="text-ink-4" />}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-2 text-h2 font-semibold text-ink">
            {loc.name}
            {ctx.currentLocation?.id === loc.id ? <Badge tone="info">You are here</Badge> : null}
          </h2>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-small text-ink-3">
            {loc.local_name ? <span lang="ml">{loc.local_name}</span> : null}
            {loc.short_name ? <span>Short name: <span className="text-ink-2">{loc.short_name}</span></span> : null}
            {place ? <span className="inline-flex items-center gap-1"><MapPin size={12} aria-hidden />{place}</span> : null}
            {loc.phone ? <span className="figures inline-flex items-center gap-1"><Phone size={12} aria-hidden />{phoneText(loc.phone)}</span> : null}
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-control border border-line bg-sunken px-3 py-1.5 text-caption text-ink-3">
          {idLabel}<span className="figures text-table font-semibold text-ink">{loc.location_code}</span>
          {!can("locations.manage") ? <Lock size={12} aria-hidden /> : null}
        </span>
      </header>
      <nav aria-label={t("{Location} sections")} className="flex gap-1 overflow-x-auto border-b border-line">
        {tabs.map(([x, label]) => (
          <Link key={x} href={href(x)} aria-current={tab === x ? "page" : undefined}
            className={`-mb-px shrink-0 border-b-2 px-4 py-2 text-table ${tab === x ? "border-brand font-semibold text-brand-text" : "border-transparent text-ink-2 hover:text-ink"}`}>
            {label}
          </Link>
        ))}
      </nav>
      {body}
    </div>
  );
}
