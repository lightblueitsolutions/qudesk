import { FinishLeaving } from "@/components/offline/finish-leaving";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Check, Circle } from "lucide-react";
import { AddLocation } from "@/components/settings/add-location";
import { LocationForm } from "@/components/settings/location-form";
import { OrganisationForm } from "@/components/settings/organisation-form";
import { ActionButton } from "@/components/ui/action-button";
import { Toaster } from "@/components/ui/toaster";
import { setupStepsAction } from "@/lib/setup/wizard-actions";
import { FinishSetup } from "@/components/setup/finish-setup";
import { openShell } from "@/lib/context/shell";
import { phoneCodeOf } from "@/lib/context/types";
import { createT } from "@/lib/labels/format";
import { getOrganisation, listLocations, listUserNames } from "@/lib/admin/data";
import { rpc } from "@/lib/server/rpc";

export const metadata: Metadata = { title: "Set up" };

function Step({ n, done, title, note }: { n: number; done: boolean; title: string; note: string }) {
  return (
    <header className="flex items-start gap-3">
      <span className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full ${done ? "bg-ok text-white" : "border border-line text-ink-3"}`} aria-hidden>
        {done ? <Check size={16} /> : <span className="figures text-small">{n}</span>}
      </span>
      <div>
        <h2 className="text-h3 font-semibold text-ink">{title}</h2>
        <p className="text-small text-ink-3">{note} <span className={done ? "text-ok" : "text-warn"}>{done ? "Done." : "To do."}</span></p>
      </div>
    </header>
  );
}

/**
 * First-login setup (LBIT v4.1 §2.5, D-0148). A Super Admin lands here before any module until
 * the organisation's details, registered address, regional defaults, {location} word, support
 * desk and the first {location}'s contact details are in. Each step saves with its own button;
 * Finish is open once nothing is missing.
 */
export default async function SetupPage() {
  const shell = await openShell();
  if (shell.kind !== "tenant") redirect("/");
  const ctx = shell.ctx;
  if (!ctx.user.isSuperAdmin || ctx.organisation.setupCompleted) redirect("/");
  const t = createT(ctx.labels);
  const [org, locations, users, status] = await Promise.all([
    getOrganisation(), listLocations(), listUserNames(), rpc<{ missing: string[] }>("setup_status"),
  ]);
  if (!org) redirect("/");
  const missing = new Set(status.ok ? status.data.missing : ["support", "address", "location_contact"]);
  const first = locations[0];
  const regional = {
    default_country: org.default_country, default_country_code: org.default_country_code, default_time_zone: org.default_time_zone,
    default_time_format: org.default_time_format, default_date_format: org.default_date_format, default_region: org.default_region, default_currency: org.default_currency,
  };
  const idLabel = t("{Location} ID");
  const orgDone = !missing.has("support") && !missing.has("address");

  return (
    <main className="min-h-dvh bg-page">
      <FinishLeaving />
      <Toaster />
      <div className="mx-auto flex max-w-240 flex-col gap-8 p-4 tablet:p-8">
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element -- static SVG asset from the design system */}
          <img src="/brand/qudesk-lockup-horizontal.svg" alt="QuDesk" height={28} className="mb-6 h-7 w-auto" />
          <h1 className="text-h1 font-semibold text-ink">Set up {org.name}</h1>
          <p className="mt-1 max-w-160 text-table text-ink-2">
            {t("A few details before your team starts. Everything here can be changed later in Settings. Save each step, then finish.")}
          </p>
        </div>

        <section className="flex flex-col gap-4" data-testid="setup-organisation">
          <Step n={1} done={orgDone} title={t("{Organisation}, address and support desk")}
            note={t("Your name, what you call a {location}, regional defaults, registered address and who your team calls for help.")} />
          <OrganisationForm labels={ctx.labels} org={org} canEdit />
        </section>

        <section className="flex flex-col gap-4" data-testid="setup-location">
          <Step n={2} done={!missing.has("location_contact")} title={t("Your first {location}")}
            note={t("Its names, phone number, email and address. These print on {token_plural}.")} />
          {first ? (
            <LocationForm part="all" labels={ctx.labels} loc={first} canDetails canRegional idLabel={idLabel}
              countryCode={first.country_code ?? phoneCodeOf(ctx)} org={regional} users={users} />
          ) : <AddLocation labels={ctx.labels} label={t("Add {location}")} idLabel={idLabel} org={regional} users={users} />}
        </section>

        <section className="flex flex-col gap-4">
          <Step n={3} done title="Words (optional)"
            note={t("QuDesk uses plain words such as {location}, {counter} and {person}. Rename any of them later in Settings, Words.")} />
        </section>

        <div className="flex flex-col gap-2 border-t border-line pt-6">
          {missing.size ? (
            <p className="flex items-center gap-2 text-small text-ink-2"><Circle size={12} aria-hidden className="text-warn" />
              Still to do: {[missing.has("support") ? "support desk" : "", missing.has("address") ? "registered address" : "", missing.has("location_contact") ? t("{location} phone and email") : ""].filter(Boolean).join(", ")}.
            </p>
          ) : null}
          <FinishSetup ready={missing.size === 0} />
          <div className="flex flex-wrap items-center gap-3">
            <ActionButton action={setupStepsAction} fields={{ on: "0" }} className="qd-btn qd-btn--ghost" busy="Closing…" testId="skip-setup">Don&apos;t show setup again</ActionButton>
            <p className="text-small text-ink-3">{t("You can fill in the rest in Settings, and switch these steps on again in {Organisation} details.")}</p>
          </div>
        </div>
      </div>
    </main>
  );
}
