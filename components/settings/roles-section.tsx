import type { ShellContext } from "@/lib/context/types";
import { formatText } from "@/lib/labels/format";
import { PERMISSIONS } from "@/lib/permissions/catalogue";
import { listRoles, rolePermissions } from "@/lib/server/queries";
import { supabaseServer } from "@/lib/supabase/server";
import { Panel, Table, Td } from "@/components/ui/panel";
import { RoleSheet, type PermissionGroup } from "./role-sheet";

/** Settings, Roles (ux-spec §10.15): Role · Based on template · Users · Changed. */
export async function RolesSection({ ctx }: { ctx: ShellContext }) {
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const db = await supabaseServer();
  const [roles, perms, users] = await Promise.all([
    listRoles(),
    rolePermissions(),
    db.from("users").select("role_id").neq("status", "deactivated").limit(10000),
  ]);
  const counts = new Map<string, number>();
  for (const u of (users.data ?? []) as { role_id: string }[]) counts.set(u.role_id, (counts.get(u.role_id) ?? 0) + 1);

  const byModule = new Map<string, PermissionGroup>();
  for (const p of PERMISSIONS) {
    const g = byModule.get(p.module) ?? { module: p.module, items: [] };
    g.items.push({ key: p.key, label: formatText(p.description, ctx.labels), held: can(p.key) });
    byModule.set(p.module, g);
  }
  const groups = [...byModule.values()];
  const name = (n: string) => formatText(n, ctx.labels);
  const fmt = (iso: string) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: ctx.clock.timeZone }).format(new Date(iso));

  return (
    <Panel
      title="Roles"
      meta={`${ctx.organisation.name} · every change is audited`}
      actions={can("roles.manage") ? <RoleSheet role={null} groups={groups} canEdit title="Add role" triggerLabel="Add role" triggerClass="qd-btn qd-btn--primary qd-btn--sm" /> : null}
      bodyClassName=""
    >
      <Table head={["Role", "Based on template", "Users", "Changed", ""]}>
        {roles.map((r) => (
          <tr key={r.id}>
            <Td><span className="font-semibold">{name(r.name)}</span>{r.description ? <span className="block text-caption text-ink-3">{name(r.description)}</span> : null}</Td>
            <Td className="text-ink-2">{r.tier === 1 ? "Super admin" : r.template_key ? "Yes" : "Custom"}</Td>
            <Td mono>{counts.get(r.id) ?? 0}</Td>
            <Td className="text-ink-2">{fmt(r.updated_at)}</Td>
            <Td className="text-right">
              <RoleSheet
                role={{ id: r.id, name: name(r.name), rawName: r.name, description: name(r.description), rawDescription: r.description, tier: r.tier, permissions: perms.get(r.id) ?? [] }}
                groups={groups}
                canEdit={can("roles.manage")}
                title={name(r.name)}
                triggerLabel={can("roles.manage") && r.tier !== 1 ? "Edit" : "View"}
                triggerClass="qd-btn qd-btn--ghost qd-btn--sm"
              />
            </Td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}
