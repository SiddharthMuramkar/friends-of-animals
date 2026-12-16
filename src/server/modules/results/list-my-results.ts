// listMyResults: published competition results for the signed-in member's
// own entries and, for a verified guardian, their children's entries,
// together with any issued certificates for those registrations.
// Unapproved, rejected and unpublished releases are never returned.
//
// Loads under plain Node: relative imports only, no "server-only".

import { and, asc, desc, eq, inArray, isNotNull, not, or } from "drizzle-orm";

import { authorize } from "../../access/can";
import {
  certificate,
  competition,
  entry,
  fileAsset,
  participantProfile,
  registration,
  resultAward,
  resultRelease,
} from "../../db/schema";
import type { UseCaseContext } from "../../use-cases";
import type { CertificateType } from "../certificates/domain/status";
import type { AwardBand } from "../competitions/domain/award-schemes";
import type { Discipline } from "../competitions/domain/vocabulary";
import { participationWithdrawn } from "../consent/participation-withdrawal";
import type { RoundOutcome } from "../judging/domain/outcomes";
import { visibleProfiles } from "../participants/list-my-registrations";

export type MyResultCertificate = {
  id: string;
  number: string;
  type: CertificateType;
  awardLabel: string | null;
  downloadable: boolean;
};

export type MyResult = {
  entryId: string;
  entryCode: string;
  entryTitle: string;
  discipline: Discipline;
  registrationId: string;
  participantName: string;
  /** The member's own, or a child's they look after as a guardian. */
  whose: "mine" | "child";
  competition: { id: string; name: string; slug: string };
  publishedAt: Date;
  outcome: RoundOutcome;
  awardBand: AwardBand | null;
  awardPosition: number | null;
  certificates: MyResultCertificate[];
};

const CERTIFICATE_ORDER: Record<CertificateType, number> = {
  winner: 0,
  runner_up: 1,
  finalist: 2,
  special_mention: 3,
  school_merit: 4,
  participation: 5,
  volunteer_service: 6,
};

export async function listMyResults(ctx: UseCaseContext): Promise<MyResult[]> {
  await authorize(ctx, "results.list_mine");
  if (ctx.actor.kind !== "user") throw new Error("unreachable");
  const visible = await visibleProfiles(ctx.db, ctx.actor.userId);
  if (visible.size === 0) return [];

  const rows = await ctx.db
    .select({
      entryId: entry.id,
      entryCode: entry.code,
      entryTitle: entry.title,
      discipline: entry.discipline,
      registrationId: entry.registrationId,
      profileId: entry.participantProfileId,
      participantName: participantProfile.fullName,
      competitionId: competition.id,
      competitionName: competition.name,
      competitionSlug: competition.slug,
      publishedAt: resultRelease.publishedAt,
      outcome: resultAward.outcome,
      awardBand: resultAward.awardBand,
      awardPosition: resultAward.awardPosition,
    })
    .from(entry)
    .innerJoin(
      registration,
      and(
        eq(registration.id, entry.registrationId),
        eq(registration.competitionId, entry.competitionId),
        eq(registration.participantProfileId, entry.participantProfileId)
      )
    )
    .innerJoin(competition, eq(competition.id, entry.competitionId))
    .innerJoin(
      resultRelease,
      and(
        eq(resultRelease.competitionId, competition.id),
        eq(resultRelease.status, "published")
      )
    )
    .innerJoin(
      participantProfile,
      eq(participantProfile.id, entry.participantProfileId)
    )
    .leftJoin(
      resultAward,
      and(
        eq(resultAward.releaseId, resultRelease.id),
        eq(resultAward.entryId, entry.id)
      )
    )
    .where(
      and(
        inArray(entry.participantProfileId, [...visible.keys()]),
        eq(competition.status, "results_published"),
        isNotNull(resultRelease.publishedAt),
        or(
          isNotNull(resultAward.entryId),
          and(
            isNotNull(entry.submittedAt),
            eq(registration.status, "confirmed"),
            not(
              participationWithdrawn(
                registration.participantProfileId,
                registration.competitionId
              )
            )
          )
        )
      )
    )
    .orderBy(desc(resultRelease.publishedAt), desc(entry.id));

  if (rows.length === 0) return [];

  const registrationIds = [...new Set(rows.map((r) => r.registrationId))];
  const certRows = await ctx.db
    .select({
      id: certificate.id,
      registrationId: certificate.registrationId,
      number: certificate.number,
      type: certificate.type,
      awardLabel: certificate.awardLabel,
      renderStatus: certificate.renderStatus,
      pdfFileId: fileAsset.id,
    })
    .from(certificate)
    .innerJoin(
      registration,
      and(
        eq(registration.id, certificate.registrationId),
        eq(registration.competitionId, certificate.competitionId),
        eq(registration.participantProfileId, certificate.participantProfileId)
      )
    )
    .leftJoin(
      fileAsset,
      and(
        eq(fileAsset.id, certificate.pdfFileId),
        eq(fileAsset.status, "clean"),
        eq(fileAsset.purpose, "certificate_pdf")
      )
    )
    .where(
      and(
        inArray(certificate.registrationId, registrationIds),
        eq(certificate.status, "issued")
      )
    )
    .orderBy(asc(certificate.number));

  const certsByRegistration = new Map<string, MyResultCertificate[]>();
  for (const cert of certRows) {
    if (!cert.registrationId) continue;
    const list = certsByRegistration.get(cert.registrationId) ?? [];
    list.push({
      id: cert.id,
      number: cert.number,
      type: cert.type,
      awardLabel: cert.awardLabel,
      downloadable: cert.renderStatus === "rendered" && cert.pdfFileId !== null,
    });
    certsByRegistration.set(cert.registrationId, list);
  }
  for (const list of certsByRegistration.values()) {
    list.sort(
      (a, b) =>
        CERTIFICATE_ORDER[a.type] - CERTIFICATE_ORDER[b.type] ||
        a.number.localeCompare(b.number)
    );
  }

  return rows.map((row) => ({
    entryId: row.entryId,
    entryCode: row.entryCode,
    entryTitle: row.entryTitle,
    discipline: row.discipline,
    registrationId: row.registrationId,
    participantName: row.participantName,
    whose: visible.get(row.profileId)!.whose,
    competition: {
      id: row.competitionId,
      name: row.competitionName,
      slug: row.competitionSlug,
    },
    publishedAt: row.publishedAt!,
    outcome: row.outcome ?? "none",
    awardBand: row.awardBand ?? null,
    awardPosition: row.awardPosition ?? null,
    certificates: certsByRegistration.get(row.registrationId) ?? [],
  }));
}
