import type { Metadata } from "next";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel } from "@/components/ui/panel";
import { AcceptHandover } from "@/components/settings/accept-handover";
import { getShellContext } from "@/lib/context/shell";
import { rpc } from "@/lib/server/rpc";

export const metadata: Metadata = { title: "Super Admin offer" };

/** Where an offered Super Admin accepts or declines, with their own fresh code (v4.1 §5.6, D-0149). */
export default async function HandoverPage() {
  const ctx = await getShellContext();
  const r = await rpc<{ id: string; mode: "grant" | "transfer"; from_name: string; expires_at: string } | null>("my_super_admin_offer");
  const offer = r.ok ? r.data : null;
  return (
    <PageFrame ctx={ctx} crumb="" title="Super Admin offer">
      <Panel title={offer ? "You have been offered the Super Admin role" : "No open offer"} className="max-w-160">
        {offer ? (
          <AcceptHandover id={offer.id}
            text={offer.mode === "transfer"
              ? `${offer.from_name} wants to hand the Super Admin role over to you. When you accept, you get full control and they move to another role.`
              : `${offer.from_name} wants to make you a Super Admin as well. When you accept, you get full control of every setting and every account.`} />
        ) : <p className="text-table text-ink-3">There is nothing to accept. An offer lasts 24 hours.</p>}
      </Panel>
    </PageFrame>
  );
}
