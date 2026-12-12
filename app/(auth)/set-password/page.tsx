import type { Metadata } from "next";
import { BareCard } from "@/components/auth/bare-card";
import { SetPasswordForm } from "@/components/auth/set-password-form";

export const metadata: Metadata = { title: "Set your password" };

export default function SetPasswordPage() {
  return (
    <BareCard>
      <SetPasswordForm />
    </BareCard>
  );
}
