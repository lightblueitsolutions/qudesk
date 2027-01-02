import Link from "next/link";
import { Lock } from "lucide-react";
import { AiSwitch } from "@/components/ai/ai-forms";
import { aiWithheld } from "@/lib/ai/data";

/** Why the {organisation} cannot have it, with a lock (v8.1 §22.4, §22.5). */
export function AiLocked({ why, testId }: { why: string; testId: string }) {
  return (
    <p className="flex items-center gap-2 text-table text-ink-2" data-testid={testId}>
      <Lock aria-hidden className="size-4 shrink-0 text-ink-3" />
      {why === "plan" ? (
        <span>Your plan doesn&rsquo;t include AI assistant access. To add it, see <Link href="/settings/subscription" className="text-brand underline">Subscription</Link>.</span>
      ) : <span>AI assistant access is not open yet.</span>}
    </p>
  );
}

/**
 * The one AI setting of a role (v8.1 §22.5, D-0420), beside its Two-factor card and saved on its own. No for every role,
 * new and copied ones too; the Super Admin's role always has it. Switching it off disconnects everybody on the role at
 * once. While the {organisation} cannot have it, it can only be switched off; the database refuses the rest too.
 */
export async function RoleAiAssistant({ roleId, on, superAdminRole, canEdit, usersWord }: {
  roleId: string; on: boolean; superAdminRole: boolean; canEdit: boolean; usersWord: string;
}) {
  const withheld = await aiWithheld();
  return (
    <section className="rounded-panel border border-line bg-surface shadow-card" data-testid="role-ai-assistant">
      <header className="border-b border-line px-4 py-3">
        <h2 className="text-h3 font-semibold text-ink">AI assistant (MCP)</h2>
        <p className="text-small text-ink-3">
          Whether {usersWord} on this role may connect an AI app they use, such as Claude or ChatGPT. Each person then switches it on for
          themselves. The AI only ever gets what this role allows.
        </p>
      </header>
      <div className="flex flex-col gap-2 p-4">
        <AiSwitch kind="role" roleId={roleId} checked={superAdminRole || on} disabled={!canEdit || superAdminRole || (!!withheld && !on)} testId="role-ai-switch"
          label="Allow AI assistant (MCP)"
          help={superAdminRole ? "The Super Admin role always has it." : "Switching it off disconnects everyone on this role at once."} />
        {withheld ? <AiLocked why={withheld} testId="role-ai-locked" /> : null}
      </div>
    </section>
  );
}
