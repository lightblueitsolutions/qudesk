import type { Metadata } from "next";
import { CloseDesk } from "@/components/offline/close-desk";
import { SignInForm } from "@/components/auth/sign-in-form";
import { SignInLayout } from "@/components/auth/sign-in-layout";

export const metadata: Metadata = { title: "Sign in · QuDesk" };

/**
 * Sign in (ux-spec §10.17; split layout D-0154). Also where a signed-out visitor lands from
 * the root address. The page never says why someone was signed out: after any sign-out,
 * everyone sees the same page (owner rule, D-0154).
 */
export default function SignInPage() {
  return (
    <SignInLayout>
      <SignInForm />
      <CloseDesk />
    </SignInLayout>
  );
}
