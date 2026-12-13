import { Lock } from "lucide-react";
import { AiSwitch } from "@/components/ai/ai-forms";
import { aiPlanAllows } from "@/lib/ai/data";

/**
 * A role's one AI item in Role Master, "AI assistant (MCP)" (LBIT v6.1 §22.5, owner 13 Dec 2026).
 * Off for every role, new and copied included; always On for the Super Admin role. When ticked,
 * each user on the role sees AI Assistant in their profile and switches it on for themselves.
 * Unticking ends the AI connections of everyone on the role at once. There is no organisation
 * switch: to stop AI for everyone, untick it here on each role. Locked when the plan does not
 * include AI assistant access (the database refuses it too).
 */
export async function RoleAiAssistant({ roleId, on, superAdminRole, canEdit, usersWord }: {
  roleId: string; on: boolean; superAdminRole: boolean; canEdit: boolean; usersWord: string;
}) {
  const plan = await aiPlanAllows();
  const planOk = !plan.ok || plan.data;
  const checked = superAdminRole || on;
  return (
    <section className="rounded-panel border border-line bg-surface" data-testid="role-ai-assistant">
      <header className="border-b border-line px-4 py-3">
        <h2 className="text-h3 font-semibold text-ink">AI assistant (MCP)</h2>
        <p className="text-small text-ink-3">
          Tick to let {usersWord} on this role connect an AI app they use, such as Claude or ChatGPT. Each person then switches it on for
          themselves in My profile, AI Assistant. The AI only ever gets what this role allows.
        </p>
      </header>
      <div className="flex flex-col gap-2 p-4">
        <AiSwitch kind="role" roleId={roleId} checked={checked} disabled={!canEdit || superAdminRole || (!planOk && !on)} testId="role-ai-switch"
          label="AI assistant (MCP)"
          help={superAdminRole ? "The Super Admin role always has it." : "Off by default. Unticking disconnects everyone on this role at once."} />
        {planOk ? null : (
          <p className="flex items-center gap-2 text-caption text-ink-3" data-testid="role-ai-plan-locked">
            <Lock aria-hidden className="size-4 shrink-0" />
            Your plan does not include AI assistant access. To add it, ask about an upgrade from Settings, Subscription.
          </p>
        )}
      </div>
    </section>
  );
}
