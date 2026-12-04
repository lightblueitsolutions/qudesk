import Link from "next/link";
import { OrgStatusButton } from "@/components/platform/org-status";
import { PlatformFrame } from "@/components/platform/frame";
import { Badge, Panel, Table, Td } from "@/components/ui/panel";
import { platformOrganisations } from "@/lib/server/platform-queries";
import { createT, GENERIC_LABELS } from "@/lib/labels/format";

/** The platform console speaks in generic words; tenants rename theirs in Settings. */
const t = createT(GENERIC_LABELS);

export const metadata = { title: t("{Organisation_plural} · QuDesk") };

const date = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

/** Organisations list (ux-spec §10.20, template D). */
export default async function OrganisationsPage() {
  const orgs = await platformOrganisations();
  return (
    <PlatformFrame title={t("{Organisation_plural}")} actions={<Link href="/platform/onboarding" className="qd-btn qd-btn--primary">{t("New {organisation}")}</Link>}>
      <Panel title={`${orgs.length} total`} bodyClassName="">
        <Table head={["Name", "ID", "Slug", "Plan", "Branches", "Staff", "Status", "Created", ""]} empty={orgs.length ? undefined : "None yet. Use Onboarding to create the first one."}>
          {orgs.map((o) => (
            <tr key={o.id}>
              <Td className="font-semibold">{o.name}</Td>
              <Td mono>{o.org_number}</Td>
              <Td mono>{o.slug}</Td>
              <Td>{o.plan_name ?? "—"}</Td>
              <Td mono>{o.locations}</Td>
              <Td mono>{o.active_users} / {o.users}</Td>
              <Td><Badge tone={o.status === "active" ? "ok" : "bad"}>{o.status === "active" ? "Active" : "Suspended"}</Badge></Td>
              <Td mono>{date(o.created_at)}</Td>
              <Td className="text-right"><OrgStatusButton entityId={o.id} name={o.name} status={o.status} /></Td>
            </tr>
          ))}
        </Table>
      </Panel>
    </PlatformFrame>
  );
}
