import { PlatformFrame } from "@/components/platform/frame";
import { SupportForm } from "@/components/platform/support-form";
import { Panel, Table, Td } from "@/components/ui/panel";
import { platformOrganisations, supportSessions } from "@/lib/platform/data";
import { formatWhen, WRITTEN } from "@/lib/time/clock";

export const metadata = { title: "Support access log · QuDesk" };

const stamp = (iso: string) => `${formatWhen(iso, { timeZone: "UTC", timeFormat: "24h", dateFormat: WRITTEN })} UTC`;

export default async function SupportPage() {
  const [orgs, sessions] = await Promise.all([platformOrganisations(), supportSessions()]);
  const names = new Map(orgs.map((o) => [o.id, o.name]));
  return (
    <PlatformFrame title="Support access log">
      <SupportForm orgs={orgs.map((o) => ({ id: o.id, name: o.name, org_number: o.org_number }))} />
      <Panel title="Log" meta="Last 200 openings, newest first." bodyClassName="">
        <Table head={["When", "Which", "Reason", "Expires"]} empty={sessions.length ? undefined : "No support access yet."}>
          {sessions.map((s) => (
            <tr key={s.id}><Td mono>{stamp(s.created_at)}</Td><Td>{names.get(s.entity_id) ?? s.entity_id}</Td><Td>{s.reason}</Td><Td mono>{stamp(s.expires_at)}</Td></tr>
          ))}
        </Table>
      </Panel>
    </PlatformFrame>
  );
}
