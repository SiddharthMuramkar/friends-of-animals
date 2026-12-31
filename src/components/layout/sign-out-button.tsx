import { LogOut } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { SubmitButton } from "@/components/form";

import { signOutCurrentSessionAction } from "./session-actions";
import { SignOutForm } from "./sign-out-form";

export async function SignOutButton({ className }: { className?: string }) {
  const t = await getTranslations("account.sessions");

  return (
    <SignOutForm action={signOutCurrentSessionAction}>
      <SubmitButton
        variant="quiet"
        pendingLabel={t("signingOut")}
        className={className}
      >
        <LogOut aria-hidden="true" />
        {t("signOut")}
      </SubmitButton>
    </SignOutForm>
  );
}
