import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { DatabaseWake } from "@/components/site/database-wake";
import { ROUTES } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";

import { AuthPage } from "../../_components/auth-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("authPhone.signUp.meta");
  return pageMetadata({
    title: t("title"),
    description: t("description"),
    path: ROUTES.signUpPhone.path,
  });
}

export default function Page({ searchParams }: PageProps<"/sign-up/phone">) {
  return (
    <>
      {/* As on /sign-up (#324 round 3). */}
      <DatabaseWake />
      <AuthPage intent="sign-up" channel="phone" searchParams={searchParams} />
    </>
  );
}
