import Link from "next/link";
import { AiSwitch } from "@/components/ai/ai-forms";
import { supabaseServer } from "@/lib/supabase/server";

/**
 * A role's AI assistant card (LBIT v6.1 §22.5, D-0218), beside its Two-factor card. Saved on
 * its own; switching Off ends the connections of everyone on the role at once. When the
 * organisation switch is Off the card says so and links to it, and the role switch is locked.
 */
export async function RoleAiAssistant({ roleId, on, canEdit, usersWord, offText }: {
  roleId: string; on: boolean; canEdit: boolean; usersWord: string; offText: string;
}) {
  const db = await supabaseServer();
  const { data } = await db.from("entities").select("ai_assistant_on").single();
  const tenantOn = data?.ai_assistant_on === true;
  return (
    <section className="rounded-panel border border-line bg-surface" data-testid="role-ai-assistant">
      <header className="border-b border-line px-4 py-3">
        <h2 className="text-h3 font-semibold text-ink">AI assistant</h2>
        <p className="text-small text-ink-3">Whether {usersWord} on this role may connect an AI app they use. The AI only ever gets what this role allows.</p>
      </header>
      <div className="flex flex-col gap-2 p-4">
        <AiSwitch kind="role" roleId={roleId} checked={on} disabled={!canEdit || !tenantOn} testId="role-ai-switch"
          label="Allow AI assistant" help="Switching Off disconnects everyone on this role at once." />
        {tenantOn ? null : (
          <p className="text-caption text-ink-3" data-testid="role-ai-tenant-off">
            {offText} <Link href="/settings/ai-assistant" className="text-brand underline">AI Assistant settings</Link>
          </p>
        )}
      </div>
    </section>
  );
}
