import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { DatabaseWake } from "@/components/site/database-wake";
import { ROUTES } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";

import { AuthPage } from "../_components/auth-page";
import { MessagesConsentField } from "../_components/messages-consent-field";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth.signUp.meta");
  return pageMetadata({
    title: t("title"),
    description: t("description"),
    path: ROUTES.signUp.path,
  });
}

export default function Page({ searchParams }: PageProps<"/sign-up">) {
  return (
    <>
      {/* The form opens without the database; wake a sleeping one for
          the code request while the Visitor types (#324 round 3). */}
      <DatabaseWake />
      <AuthPage
        intent="sign-up"
        searchParams={searchParams}
        consentField={
          // The current messages consent text comes from the database at
          // request time; the rest of the page is prerendered.
          <Suspense fallback={null}>
            <MessagesConsentField />
          </Suspense>
        }
      />
    </>
  );
}
