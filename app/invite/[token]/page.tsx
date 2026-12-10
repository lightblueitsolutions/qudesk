import type { Metadata } from "next";
import { createHash } from "node:crypto";
import { BareCard } from "@/components/auth/bare-card";
import { InviteForm } from "@/components/auth/invite-form";
import { serverRpcSecret, supabaseAnon } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Set your password", robots: { index: false } };

/** An invite link (v4.1 §5.2, D-0149): the person sets their own password. Works once, for 3 days. */
export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const ok = /^[A-Za-z0-9_-]{43}$/.test(token);
  const hash = createHash("sha256").update(token).digest("hex");
  const { data } = ok ? await supabaseAnon().rpc("auth_invite_info", { p_secret: serverRpcSecret(), p_token_hash: hash }) : { data: null };
  const info = (data ?? { ok: false }) as { ok: boolean; full_name?: string; username?: string; organisation?: string };
  return (
    <BareCard showProduct>
      {info.ok ? (
        <div className="flex flex-col gap-4">
          <div>
            <h1 className="text-h2 font-semibold text-ink">Welcome, {info.full_name}</h1>
            <p className="text-small text-ink-3">{info.organisation}. Your username is <span className="font-mono text-ink-2">{info.username}</span>.</p>
          </div>
          <InviteForm token={token} />
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <h1 className="text-h2 font-semibold text-ink">This link no longer works</h1>
          <p className="text-table text-ink-2">Invite links work once, for 3 days. Ask whoever added you for a new one.</p>
        </div>
      )}
    </BareCard>
  );
}
