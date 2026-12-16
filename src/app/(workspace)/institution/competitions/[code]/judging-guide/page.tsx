import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { ROUTES } from "@/lib/routes";
import { as, currentActor } from "@/server/app";
import { DomainError } from "@/server/errors";
import type { GetJudgingGuideResult } from "@/server/modules/judging";

import { JudgingGuideShell, JudgingGuideView } from "./_components/guide-view";

// The judging guide: FOA's framework, then the published rubric of
// each discipline, for coordinators of registered institutions before
// their school round opens.

// Render the document on each request so its scripts carry the CSP nonce.
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("judgingGuide.meta");
  return {
    title: t("title"),
    description: t("description"),
    robots: { index: false, follow: false },
  };
}

type Params =
  PageProps<"/institution/competitions/[code]/judging-guide">["params"];

export default async function Page({
  params,
}: PageProps<"/institution/competitions/[code]/judging-guide">) {
  await connection();
  const t = await getTranslations("judgingGuide");
  return (
    <JudgingGuideShell>
      <Suspense
        fallback={<p className="mt-8 text-ink-muted">{t("loading")}</p>}
      >
        <Guide params={params} />
      </Suspense>
    </JudgingGuideShell>
  );
}

/** Runs the page's use case; undefined when the policy refuses. */
async function load(code: string): Promise<GetJudgingGuideResult | undefined> {
  const actor = await currentActor();
  if (actor.kind !== "user") redirect(ROUTES.signIn.path);
  try {
    return await as(actor).getJudgingGuide({ code });
  } catch (error) {
    if (error instanceof DomainError && error.code === "forbidden") {
      return undefined;
    }
    throw error;
  }
}

async function Guide({ params }: { params: Params }) {
  // Next has decoded the segment already; decoding it again would throw
  // on a stray `%` instead of finding no competition.
  const { code } = await params;
  const result = await load(code);
  return <JudgingGuideView result={result} />;
}
