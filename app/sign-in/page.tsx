import type { Metadata } from "next";
import { BareCard } from "@/components/auth/bare-card";
import { SignInForm } from "@/components/auth/sign-in-form";

export const metadata: Metadata = { title: "Sign in · QuDesk" };

const NOTICES: Record<string, string> = {
  idle: "You were signed out after 8 hours without activity.",
  password_set: "Your password is set. Sign in with your username and new password.",
};

/** Sign in (template J, ux-spec §10.17). */
export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const reason = (await searchParams).reason;
  return (
    <BareCard showProduct>
      <SignInForm notice={typeof reason === "string" ? NOTICES[reason] : undefined} />
    </BareCard>
  );
}
