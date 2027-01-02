import { SignInLayout } from "@/components/auth/sign-in-layout";
import { BareSkeleton } from "@/components/shell/bare-skeleton";

export default function Loading() {
  return <SignInLayout eyebrow="AI assistant" title="Connect an AI assistant" lead="Link your AI assistant to your QuDesk account."><BareSkeleton tall /></SignInLayout>;
}
