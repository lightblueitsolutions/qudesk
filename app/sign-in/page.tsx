import type { Metadata } from "next";
import { SignInForm } from "@/components/auth/sign-in-form";
import { SignInLayout } from "@/components/auth/sign-in-layout";

export const metadata: Metadata = { title: "Sign in · QuDesk" };

const NOTICES: Record<string, string> = {
  idle: "You were signed out after 8 hours without activity.",
  password_set: "Your password is set. Sign in with your username and new password.",
};

/** Sign in (ux-spec §10.17; split layout D-0151). Also where a signed-out visitor lands from the root address. */
export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const reason = (await searchParams).reason;
  return (
    <SignInLayout>
      <SignInForm notice={typeof reason === "string" ? NOTICES[reason] : undefined} />
    </SignInLayout>
  );
}
