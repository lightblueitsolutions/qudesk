import { FinishLeaving } from "@/components/offline/finish-leaving";
import type { Metadata } from "next";
import { SignInLayout } from "@/components/auth/sign-in-layout";
import { ConnectPanel } from "@/components/ai/connect-panel";
import { connectView, validAuthorizationId } from "@/lib/ai/connect-data";
import { refusalText } from "@/lib/ai/view";

export const metadata: Metadata = { title: "Connect an AI assistant · QuDesk" };
export const dynamic = "force-dynamic";

/**
 * The AI connect page (LBIT v6.1 §22.2). The AI app opens it through Supabase's OAuth server;
 * the proxy has already sent a signed-out visitor through the normal sign-in (with two-factor)
 * and back here. Shows who is signed in, the {organisation}, the AI app's name, the second
 * step when the role needs it, then Allow or Cancel.
 */
export default async function ConnectAllowPage({ searchParams }: PageProps<"/connect-ai/allow">) {
  const sp = await searchParams;
  const aid = Array.isArray(sp.authorization_id) ? sp.authorization_id[0] : sp.authorization_id;
  const view = validAuthorizationId(aid) ? await connectView(aid) : ({ kind: "expired" } as const);
  const appName = "appName" in view ? view.appName : "your AI app";
  const title = view.kind === "expired" || view.kind === "redirect" ? "Connect an AI assistant" : `Connect ${appName} to QuDesk`;
  const lead = view.kind === "expired" || view.kind === "redirect" ? "Link your AI assistant to your QuDesk account." : `${appName} wants to connect to your account.`;
  return (
    <SignInLayout eyebrow="AI assistant" title={title} lead={lead}>
      <FinishLeaving />
      <ConnectPanel
        authorizationId={validAuthorizationId(aid) ? aid : ""}
        view={view.kind}
        appName={appName}
        redirectUrl={view.kind === "redirect" ? view.url : undefined}
        refusal={view.kind === "refused" ? refusalText(view.reason) ?? undefined : undefined}
        who={"state" in view && view.state ? { name: view.state.user_name, username: view.state.username, organisation: view.state.organisation, role: view.state.role_name } : undefined}
        canApp={view.kind === "second_step" ? view.canApp : false}
        canEmail={view.kind === "second_step" ? view.canEmail : false}
      />
    </SignInLayout>
  );
}
