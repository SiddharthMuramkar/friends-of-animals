import { redirect } from "next/navigation";
import { as, currentActor } from "@/server/app";
import { productionDeps } from "@/server/deps";
import { MY_CERTIFICATES } from "@/lib/app-routes";
import { DomainError } from "@/server/errors";
import { canProcess } from "@/server/modules/files/domain/capabilities";
import { ROUTES } from "@/lib/routes";
import { CertificatesView } from "./_components/certificates-view";
export const instant = false;
export const metadata = {
  title: "Certificates",
  robots: { index: false, follow: false },
};
async function prepareShare(certificateId: string) {
  "use server";
  try {
    const result = await as(await currentActor()).requestCertificateShare({
      certificateId,
    });
    redirect(
      `${MY_CERTIFICATES}?share=${result.ok ? result.status : "unavailable"}`
    );
  } catch (error) {
    if (error instanceof DomainError && error.code === "forbidden")
      redirect(`${MY_CERTIFICATES}?share=unavailable`);
    throw error;
  }
}
export default async function Page({
  searchParams,
}: PageProps<"/dashboard/certificates">) {
  const actor = await currentActor();
  if (actor.kind !== "user") redirect(ROUTES.signIn.path);
  const [rows, query] = await Promise.all([
    as(actor).listMyCertificates(),
    searchParams,
  ]);
  const canPrepareShare = canProcess(productionDeps().files, "stamping");
  return (
    <CertificatesView
      rows={rows}
      share={query.share}
      canPrepareShare={canPrepareShare}
      prepareShare={prepareShare}
    />
  );
}
